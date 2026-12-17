import {
  Body,
  Controller,
  Get,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequestUser } from '../auth/interfaces/authenticated-request.interface';
import { PaymentsService } from './payments.service';
import { PaymentConfirmationService } from './payment-confirmation.service';
import { RefundsService } from './refunds.service';
import { Payment } from './entities/payment.entity';
import { InitiatePaymentDto } from './dto/initiate-payment.dto';
import { PaymentResponseDto } from './dto/payment-response.dto';
import { ListPaymentsQueryDto } from './dto/list-payments-query.dto';
import { PaymentPageResponseDto } from './dto/payment-page-response.dto';
import { ListPaymentsCursorQueryDto } from './dto/list-payments-cursor-query.dto';
import { PaymentCursorPageResponseDto } from './dto/payment-cursor-page-response.dto';
import { VerifyReturnResponseDto } from './dto/verify-return-response.dto';
import { Throttle } from '@nestjs/throttler';
import { withSpan } from '../common/tracing';
import { IdempotencyKey } from './idempotency-key.decorator';

async function toPaymentResponse(
  payment: Payment,
  refundsService?: RefundsService,
): Promise<PaymentResponseDto> {
  if (!refundsService) return PaymentResponseDto.fromEntity(payment);
  const totals = await refundsService.getRefundedAmounts([payment.id]);
  return PaymentResponseDto.fromEntity(payment, totals.get(payment.id) ?? 0);
}

/** Same as toPaymentResponse, with one refund-total query for the whole list. */
export async function toPaymentResponses(
  payments: Payment[],
  refundsService?: RefundsService,
): Promise<PaymentResponseDto[]> {
  const totals = await refundsService?.getRefundedAmounts(
    payments.map((payment) => payment.id),
  );
  return payments.map((payment) =>
    totals
      ? PaymentResponseDto.fromEntity(payment, totals.get(payment.id) ?? 0)
      : PaymentResponseDto.fromEntity(payment),
  );
}

@ApiTags('payments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly paymentsService: PaymentsService,
    private readonly confirmationService: PaymentConfirmationService,
    @Optional() private readonly refundsService?: RefundsService,
  ) {}

  @Post('initiate')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Initiate a payment (INITIATED -> AWAITING_CONFIRMATION)',
    description:
      'Idempotent via the required Idempotency-Key header: replaying the ' +
      'same key returns the original Payment instead of creating a duplicate.',
  })
  @ApiResponse({ status: 201, type: PaymentResponseDto })
  async initiate(
    @CurrentUser() currentUser: RequestUser,
    @IdempotencyKey()
    idempotencyKey: string,
    @Body() dto: InitiatePaymentDto,
  ): Promise<PaymentResponseDto> {
    return withSpan(
      'payments.controller.initiate',
      async () => {
        const payment = await this.paymentsService.initiate(
          currentUser.id,
          idempotencyKey,
          dto,
        );
        return toPaymentResponse(payment, this.refundsService);
      },
      {
        'payment.booking_id': dto.bookingId,
        'payment.rail': dto.rail,
      },
    );
  }

  @Get('page')
  @ApiOperation({
    summary: 'List one cursor page of payments (own for users, all for admins)',
    description:
      'Newest first. `limit` defaults to 25 and is capped at 100. ' +
      '`status`, `from` and `to` filter the list; `from`/`to` are inclusive ' +
      'ISO bounds on createdAt. Pass `nextCursor` back as `cursor` to fetch ' +
      'the next page — it is null on the last page.',
  })
  @ApiResponse({ status: 200, type: PaymentCursorPageResponseDto })
  async findPage(
    @CurrentUser() currentUser: RequestUser,
    @Query() query: ListPaymentsCursorQueryDto = new ListPaymentsCursorQueryDto(),
  ): Promise<PaymentCursorPageResponseDto> {
    const page = await this.paymentsService.findAllPage(currentUser, {
      limit: query.limit,
      cursor: query.cursor,
      status: query.status,
      from: query.from,
      to: query.to,
    });
    return {
      data: await toPaymentResponses(page.items, this.refundsService),
      nextCursor: page.nextCursor,
    };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a payment by id (owner or admin only)' })
  @ApiResponse({ status: 200, type: PaymentResponseDto })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: RequestUser,
  ): Promise<PaymentResponseDto> {
    const payment = await this.paymentsService.findOne(id, currentUser);
    return toPaymentResponse(payment, this.refundsService);
  }

  @Get()
  @ApiOperation({
    summary: 'List payments (own for users, all for admins)',
    description:
      'Without query parameters this returns the full legacy array. Admins ' +
      'can filter by id / user / booking / status / date and pass limit + ' +
      'offset to receive a bounded `{ items, total }` page.',
  })
  @ApiResponse({
    status: 200,
    description: 'An array without filters, or a page when filters are given',
    type: PaymentPageResponseDto,
  })
  async findAll(
    @CurrentUser() currentUser: RequestUser,
    @Query() query: ListPaymentsQueryDto = new ListPaymentsQueryDto(),
  ): Promise<PaymentResponseDto[] | PaymentPageResponseDto> {
    const hasQuery = Object.values(query).some(
      (value) => value !== undefined && value !== '',
    );
    if (!hasQuery) {
      const payments = await this.paymentsService.findAll(currentUser);
      return toPaymentResponses(payments, this.refundsService);
    }
    const page = await this.paymentsService.findAll(currentUser, query);
    return {
      items: await toPaymentResponses(page.items, this.refundsService),
      total: page.total,
    };
  }

  @Post(':id/cancel')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Cancel a payment you own (pre-confirmation states only)',
    description:
      'Owner-only. Cancelling releases the booking unique index so the ' +
      'booking can be paid again. Confirmed/terminal payments cannot be ' +
      'cancelled and are rejected with 422.',
  })
  @ApiResponse({ status: 200, type: PaymentResponseDto })
  async cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: RequestUser,
  ): Promise<PaymentResponseDto> {
    return withSpan(
      'payments.controller.cancel',
      async () => {
        const payment = await this.paymentsService.cancel(id, currentUser);
        return PaymentResponseDto.fromEntity(payment);
      },
      { 'payment.id': id },
    );
  }

  @Post(':id/verify-return')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Bounded synchronous verify-on-return fast path for the checkout ' +
      'return leg. Never marks a payment CONFIRMED without an ' +
      'authoritative provider response — a timeout returns verified:false ' +
      'with the payment unchanged; the webhook/real-time channel remains ' +
      'authoritative.',
  })
  @ApiResponse({ status: 200, type: VerifyReturnResponseDto })
  async verifyReturn(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: RequestUser,
  ): Promise<VerifyReturnResponseDto> {
    return withSpan(
      'payments.controller.verifyReturn',
      async () => {
        const payment = await this.paymentsService.findOne(id, currentUser);
        const { payment: updated, verified } =
          await this.confirmationService.verifyOnReturn(payment);

        return {
          payment: await toPaymentResponse(updated, this.refundsService),
          verified,
        };
      },
      { 'payment.id': id },
    );
  }
}
