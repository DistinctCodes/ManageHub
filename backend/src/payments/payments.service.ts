import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Between,
  FindOptionsWhere,
  In,
  LessThanOrEqual,
  MoreThanOrEqual,
  Repository,
} from 'typeorm';
import { RequestUser } from '../auth/interfaces/authenticated-request.interface';
import { UserRole } from '../auth/enums/user-role.enum';
import { assertCurrencyCode } from '../common/currency-code';
import { MetricsService } from '../common/metrics.service';
import { withSpan } from '../common/tracing';
import { assertBookingPayable } from './payment-booking-guard.util';
import { toPagination } from './payments-query.util';
import { Payment } from './entities/payment.entity';
import { InitiatePaymentDto } from './dto/initiate-payment.dto';
import {
  NON_TERMINAL_PAYMENT_STATUSES,
  PaymentStatus,
} from './enums/payment-status.enum';
import { PaymentRail } from './enums/payment-rail.enum';
import {
  assertValidTransition,
  PaymentTransitionSource,
} from './payment-state-machine';
import {
  PaymentRailRegistry,
  PaymentRailResolution,
} from './payment-rail-registry';
import { withRequestId } from '../common/request-context';
import type { PaymentInitiationResult } from './interfaces/payment-rail-adapter.interface';
import { createPaymentProviderCircuitBreaker } from './utils/circuit-breaker';
import type { PaymentProviderCircuitBreaker } from './utils/circuit-breaker';
import { hashPaymentRequest } from './utils/idempotency-hash';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from './payments-admin-pagination.util';

import {
  decodePaymentCursor,
  encodePaymentCursor,
  PAYMENT_PAGE_DEFAULT_LIMIT,
  PAYMENT_PAGE_MAX_LIMIT,
  PaymentCursorPage,
  PaymentListOptions,
} from './payment-cursor.util';

export interface PaymentListFilters {
  id?: string;
  userId?: string;
  bookingId?: string;
  status?: PaymentStatus;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
  page?: number;
  pageSize?: number;
}

export interface PaymentPage {
  items: Payment[];
  total: number;
}

const USER_IDEMPOTENCY_KEY_CONSTRAINT = 'uq_payments_user_id_idempotency_key';
const BOOKING_NON_TERMINAL_CONSTRAINT = 'uq_payments_booking_id_non_terminal';
const POSTGRES_UNIQUE_VIOLATION = '23505';

const BLOCKING_STATUSES_FOR_NEW_PAYMENT = [
  ...NON_TERMINAL_PAYMENT_STATUSES,
  PaymentStatus.CONFIRMED,
];

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly breakers = new Map<
    string,
    PaymentProviderCircuitBreaker<[Payment], PaymentInitiationResult>
  >();

  constructor(
    @InjectRepository(Payment)
    private readonly paymentRepository: Repository<Payment>,
    private readonly railRegistry: PaymentRailRegistry,
    private readonly config: ConfigService,
    private readonly metrics: MetricsService,
  ) {}

  async initiate(
    userId: string,
    idempotencyKey: string,
    dto: InitiatePaymentDto,
  ): Promise<Payment> {
    return withSpan(
      'payments.service.initiate',
      async () => {
        if (!idempotencyKey) {
          throw new BadRequestException('Idempotency-Key header is required');
        }

        // Enforced here as well as in the DTO so a caller bypassing request
        // validation (internal service, job) can never persist a code the
        // ledger or a rail provider does not recognise (issue #1967).
        assertCurrencyCode(dto.currency);

        await assertBookingPayable(
          this.paymentRepository.manager,
          this.config,
          dto.bookingId,
          userId,
          dto.amount,
        );

        const existing = await this.findByIdempotencyKey(
          userId,
          idempotencyKey,
        );
        if (existing) {
          const replay = this.assertSamePayload(existing, dto);
          // An earlier provider call failed: try the rail again.
          if (
            replay.status === PaymentStatus.INITIATED &&
            !replay.providerReference
          ) {
            return this.progressToAwaitingConfirmation(replay);
          }
          return replay;
        }

        await this.assertBookingAvailable(dto.bookingId);

        const resolution = this.railRegistry.resolve(dto.rail);
        const payment = this.buildInitiatedPayment(
          userId,
          idempotencyKey,
          dto,
          resolution,
        );

        let saved: Payment;
        try {
          saved = await this.paymentRepository.save(payment);
        } catch (error) {
          return this.handleInsertConflict(error, userId, idempotencyKey, dto);
        }
        // Provider errors propagate; the row stays INITIATED for a retry.
        return this.progressToAwaitingConfirmation(saved, resolution);
      },
      {
        'payment.booking_id': dto.bookingId,
        'payment.rail': dto.rail,
      },
    );
  }

  async findOne(id: string, currentUser: RequestUser): Promise<Payment> {
    const payment = await this.paymentRepository.findOne({ where: { id } });
    if (!payment) {
      throw new NotFoundException('Payment not found');
    }
    this.assertCanView(payment, currentUser);
    return payment;
  }

  async cancel(id: string, currentUser: RequestUser): Promise<Payment> {
    return withSpan(
      'payments.service.cancel',
      async () => {
        const payment = await this.paymentRepository.findOne({ where: { id } });
        if (!payment) {
          throw new NotFoundException('Payment not found');
        }
        if (payment.userId !== currentUser.id) {
          throw new ForbiddenException('You may not cancel this payment');
        }
        // Void the open provider checkout first so it cannot be completed
        // after local cancellation (#2249).
        if (payment.providerReference) {
          await this.railRegistry
            .get(payment.rail)
            .cancel?.(payment.providerReference);
        }
        this.transitionStatus(payment, PaymentStatus.CANCELLED, 'cancellation');
        return this.paymentRepository.save(payment);
      },
      { 'payment.id': id },
    );
  }

  async findAll(currentUser: RequestUser): Promise<Payment[]>;
  async findAll(
    currentUser: RequestUser,
    filters: PaymentListFilters,
  ): Promise<PaymentPage>;
  async findAll(
    currentUser: RequestUser,
    filters?: PaymentListFilters,
  ): Promise<Payment[] | PaymentPage> {
    const isAdmin = currentUser.role === UserRole.ADMIN;
    if (!filters) {
      return isAdmin
        ? this.paymentRepository.find({ take: toPagination().take, order: { createdAt: 'DESC' } })
        : this.paymentRepository.find({ where: { userId: currentUser.id }, take: toPagination().take, order: { createdAt: 'DESC' } });
    }

    const where: FindOptionsWhere<Payment> = isAdmin
      ? {}
      : { userId: currentUser.id };
    if (isAdmin) {
      if (filters.id) {
        where.id = filters.id;
      }
      if (filters.userId) {
        where.userId = filters.userId;
      }
      if (filters.bookingId) {
        where.bookingId = filters.bookingId;
      }
    }
    if (filters.status) {
      where.status = filters.status;
    }

    const range = this.parseDateRange(filters.from, filters.to);
    if (range.from && range.to) {
      where.createdAt = Between(range.from, range.to);
    } else if (range.from) {
      where.createdAt = MoreThanOrEqual(range.from);
    } else if (range.to) {
      where.createdAt = LessThanOrEqual(range.to);
    }

    const limitSource = filters.limit ?? filters.pageSize;
    const requestedLimit = Number(limitSource);
    const take = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(Math.floor(requestedLimit), 1), MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE;
    const offsetSource =
      filters.offset ??
      (filters.page ? (filters.page - 1) * take : 0);
    const requestedOffset = Number(offsetSource);
    const skip = Number.isFinite(requestedOffset)
      ? Math.max(Math.floor(requestedOffset), 0)
      : 0;

    const [items, total] = await this.paymentRepository.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      take,
      skip,
    });
    return { items, total };
  }

  private parseDateRange(
    from: string | undefined,
    to: string | undefined,
  ): { from?: Date; to?: Date } {
    const parse = (value: string | undefined, endOfDay: boolean) => {
      if (!value) {
        return undefined;
      }
      const dateOnly = /^\d{4}-\d{2}-\d{2}$/.exec(value);
      if (dateOnly) {
        const [year, month, day] = value.split('-').map(Number);
        return endOfDay
          ? new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999))
          : new Date(Date.UTC(year, month - 1, day));
      }
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? undefined : date;
    };
    return { from: parse(from, false), to: parse(to, true) };
  }

  async findAllPage(
    currentUser: RequestUser,
    options: PaymentListOptions = {},
  ): Promise<PaymentCursorPage<Payment>> {
    const limit = Math.min(
      PAYMENT_PAGE_MAX_LIMIT,
      Math.max(1, options.limit ?? PAYMENT_PAGE_DEFAULT_LIMIT),
    );
    const from = options.from ? new Date(options.from) : null;
    const to = options.to ? new Date(options.to) : null;

    if (from && Number.isNaN(from.getTime())) {
      throw new BadRequestException('from must be a valid date');
    }
    if (to && Number.isNaN(to.getTime())) {
      throw new BadRequestException('to must be a valid date');
    }
    if (from && to && from > to) {
      throw new BadRequestException('from must not be after to');
    }

    const query = this.paymentRepository
      .createQueryBuilder('payment')
      .orderBy('payment.createdAt', 'DESC')
      .addOrderBy('payment.id', 'DESC')
      // Full precision: a JS Date would truncate to milliseconds.
      .addSelect('payment.createdAt::text', 'cursor_created_at')
      .take(limit + 1);

    if (currentUser.role !== UserRole.ADMIN) {
      query.andWhere('payment.userId = :userId', { userId: currentUser.id });
    }
    if (options.status) {
      query.andWhere('payment.status = :status', { status: options.status });
    }
    if (from) {
      query.andWhere('payment.createdAt >= :from', { from });
    }
    if (to) {
      query.andWhere('payment.createdAt <= :to', { to });
    }
    if (options.cursor) {
      const { createdAt, id } = decodePaymentCursor(options.cursor);
      query.andWhere(
        '(payment.createdAt, payment.id) < (:cursorCreatedAt, :cursorId)',
        { cursorCreatedAt: createdAt, cursorId: id },
      );
    }

    const { entities: rows, raw } = await query.getRawAndEntities();
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];

    return {
      items,
      nextCursor:
        hasMore && last
          ? encodePaymentCursor(
              last,
              raw.find((row) => row.payment_id === last.id)?.cursor_created_at,
            )
          : null,
    };
  }

  /**
   * The only sanctioned way to change Payment#status. Every write path in
   * this service must route through here so illegal transitions throw
   * instead of silently corrupting state. A refused transition is logged
   * and counted (issue #1941) with the origin of the attempt.
   */
  transitionStatus(
    payment: Payment,
    next: PaymentStatus,
    source: PaymentTransitionSource = 'api',
  ): Payment {
    assertValidTransition(payment.status, next, {
      paymentId: payment.id,
      source,
      logger: this.logger,
      metrics: this.metrics,
    });
    this.metrics.recordPaymentTransition(payment.status, next);
    payment.status = next;
    return payment;
  }

  private async findByIdempotencyKey(
    userId: string,
    idempotencyKey: string,
  ): Promise<Payment | null> {
    return this.paymentRepository.findOne({
      where: { userId, idempotencyKey },
    });
  }

  private assertSamePayload(
    existing: Payment,
    dto: InitiatePaymentDto,
  ): Payment {
    const requestHash = hashPaymentRequest(dto);
    const samePayload = existing.requestHash
      ? existing.requestHash === requestHash
      : this.legacySamePayload(existing, dto);

    if (!samePayload) {
      throw new UnprocessableEntityException(
        'Idempotency-Key was already used with a different request body',
      );
    }
    return existing;
  }

  /**
   * Fallback comparison for payments persisted before the request hash
   * column existed. New rows always carry a hash and are compared by it.
   */
  private legacySamePayload(
    existing: Payment,
    dto: InitiatePaymentDto,
  ): boolean {
    return (
      existing.bookingId === dto.bookingId &&
      existing.amount === dto.amount &&
      existing.currency === dto.currency.toUpperCase() &&
      this.requestedRailFor(existing) === dto.rail
    );
  }

  /**
   * Returns the rail the caller originally requested, even when initiation
   * persisted a fallback rail. Without this lookup an idempotency replay of
   * the original request would look like a different payload and be rejected.
   */
  private requestedRailFor(payment: Payment): PaymentRail {
    const requestedRail = payment.metadata?.requestedRail;
    const isKnownRail =
      requestedRail === PaymentRail.FIAT ||
      requestedRail === PaymentRail.STELLAR_CUSTODIAL ||
      requestedRail === PaymentRail.STELLAR_EXTERNAL;
    return isKnownRail && requestedRail !== payment.rail
      ? requestedRail
      : payment.rail;
  }

  private async assertBookingAvailable(bookingId: string): Promise<void> {
    const blocking = await this.paymentRepository.findOne({
      where: {
        bookingId,
        status: In(BLOCKING_STATUSES_FOR_NEW_PAYMENT),
      },
    });
    if (blocking) {
      throw new ConflictException(
        blocking.status === PaymentStatus.CONFIRMED
          ? 'This booking already has a confirmed payment'
          : 'This booking already has a payment in progress',
      );
    }
  }

  private buildInitiatedPayment(
    userId: string,
    idempotencyKey: string,
    dto: InitiatePaymentDto,
    resolution: PaymentRailResolution,
  ): Payment {
    const ttlMinutes = this.config.get<number>(
      'PAYMENT_INITIATED_TTL_MINUTES',
      30,
    );
    const requestedRail = dto.rail;
    const usedFallback =
      resolution.usedFallback && resolution.rail !== requestedRail;
    return this.paymentRepository.create({
      bookingId: dto.bookingId,
      userId,
      amount: dto.amount,
      currency: dto.currency.toUpperCase(),
      rail: resolution.rail,
      provider: dto.provider ?? null,
      status: PaymentStatus.INITIATED,
      idempotencyKey,
      requestHash: hashPaymentRequest(dto),
      metadata: usedFallback
        ? { ...(dto.metadata ?? {}), requestedRail }
        : (dto.metadata ?? null),
      expiresAt: new Date(Date.now() + ttlMinutes * 60_000),
    });
  }

  /**
   * Breakers are created lazily and kept per rail so one provider's outage
   * cannot suppress traffic to a healthy rail. Opossum closes a breaker after
   * a successful half-open action, so no manual reset is needed.
   */
  private getBreaker(
    rail: PaymentRail,
  ): PaymentProviderCircuitBreaker<[Payment], PaymentInitiationResult> {
    let breaker = this.breakers.get(rail);
    if (breaker) {
      return breaker;
    }

    const railAdapter = this.railRegistry.get(rail);
    const action = (paymentToInitiate: Payment) =>
      railAdapter.initiate(paymentToInitiate);
    breaker = createPaymentProviderCircuitBreaker(
      action,
      this.config,
      rail.toLowerCase(),
    );
    this.breakers.set(rail, breaker);
    return breaker;
  }

  /**
   * This is the only point where failover may change a Payment's rail. The
   * rail persisted here is the rail whose adapter actually received the
   * initiation call; the requested rail is retained in metadata for audit and
   * idempotency replay. Once this method has selected a rail, webhook,
   * reconciliation, and refund paths must continue to use strict
   * `get(payment.rail)` — they must never re-resolve or rewrite a stored
   * Payment's rail, or confirmation could be delivered to the wrong adapter.
   *
   * The provider call itself is wrapped in a per-rail circuit breaker and a
   * tracing span: the breaker is keyed by the actual (possibly fallback)
   * rail, so an unhealthy provider only trips its own breaker, and the
   * breaker's own `railRegistry.get(rail)` lookup stays consistent with the
   * rail already persisted on `payment` above.
   */
  private async progressToAwaitingConfirmation(
    payment: Payment,
    resolution: PaymentRailResolution = this.railRegistry.resolve(payment.rail),
  ): Promise<Payment> {
    const requestedRail = this.requestedRailFor(payment);
    if (resolution.usedFallback && resolution.rail !== requestedRail) {
      payment.rail = resolution.rail;
      payment.metadata = {
        ...(payment.metadata ?? {}),
        requestedRail,
      };
      this.logger.warn(
        withRequestId(
          `Payment ${payment.id} requested rail ${requestedRail} but rail ` +
            `${resolution.rail} is being used because the requested adapter ` +
            'is unavailable',
        ),
      );
    }

    const result = await withSpan(
      'payments.rail.initiate',
      () => this.getBreaker(payment.rail).fire(payment),
      {
        'payment.id': payment.id,
        'payment.rail': payment.rail,
      },
    );
    payment.providerReference = result.providerReference;
    this.transitionStatus(payment, PaymentStatus.AWAITING_CONFIRMATION);
    return this.paymentRepository.save(payment);
  }

  /**
   * Two initiate() calls can race past the pre-checks above and both reach
   * the insert. Only one wins; the DB unique constraints are the actual
   * source of truth. The loser recovers here instead of erroring.
   */
  private async handleInsertConflict(
    error: unknown,
    userId: string,
    idempotencyKey: string,
    dto: InitiatePaymentDto,
  ): Promise<Payment> {
    if (!this.isUniqueViolation(error)) {
      throw error;
    }

    if (this.violatedConstraint(error) === USER_IDEMPOTENCY_KEY_CONSTRAINT) {
      const winner = await this.findByIdempotencyKey(userId, idempotencyKey);
      if (winner) {
        // The winner of the race may have used the same key for a
        // different body; compare it exactly like a sequential replay.
        return this.assertSamePayload(winner, dto);
      }
    }

    if (this.violatedConstraint(error) === BOOKING_NON_TERMINAL_CONSTRAINT) {
      throw new ConflictException(
        'This booking already has a payment in progress',
      );
    }

    throw error;
  }

  private isUniqueViolation(error: unknown): boolean {
    const code = (error as any)?.code ?? (error as any)?.driverError?.code;
    return code === POSTGRES_UNIQUE_VIOLATION;
  }

  private violatedConstraint(error: unknown): string | undefined {
    return (
      (error as any)?.constraint ?? (error as any)?.driverError?.constraint
    );
  }

  private assertCanView(payment: Payment, currentUser: RequestUser): void {
    const isOwner = payment.userId === currentUser.id;
    const isAdmin = currentUser.role === UserRole.ADMIN;
    if (!isOwner && !isAdmin) {
      throw new ForbiddenException('You may not view this payment');
    }
  }
}
