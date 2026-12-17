import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { Payment } from './entities/payment.entity';
import { PaymentRail } from './enums/payment-rail.enum';
import { PaymentStatus } from './enums/payment-status.enum';
import { InitiatePaymentDto } from './dto/initiate-payment.dto';
import { UserRole } from '../auth/enums/user-role.enum';

type MockRepository = {
  findOne: jest.Mock;
  find: jest.Mock;
  create: jest.Mock;
  save: jest.Mock;
};

function makeRepository(): MockRepository {
  return {
    findOne: jest.fn(),
    find: jest.fn(),
    create: jest.fn((data) => ({ ...data })),
    save: jest.fn(async (entity) => ({
      id: entity.id ?? 'generated-id',
      ...entity,
    })),
  };
}

function makeDto(
  overrides: Partial<InitiatePaymentDto> = {},
): InitiatePaymentDto {
  return {
    bookingId: 'booking-1',
    amount: 5000,
    currency: 'usd',
    rail: PaymentRail.FIAT,
    ...overrides,
  };
}

function uniqueViolation(constraint: string) {
  return Object.assign(
    new Error('duplicate key value violates unique constraint'),
    {
      code: '23505',
      constraint,
    },
  );
}

describe('PaymentsService', () => {
  let repository: MockRepository;
  let railAdapter: { initiate: jest.Mock };
  let railRegistry: { get: jest.Mock; resolve: jest.Mock };
  let config: { get: jest.Mock };
  let metrics: { recordPaymentTransition: jest.Mock };
  let service: PaymentsService;

  beforeEach(() => {
    repository = makeRepository();
    railAdapter = {
      initiate: jest.fn().mockResolvedValue({ providerReference: 'ref-1' }),
    };
    railRegistry = {
      get: jest.fn().mockReturnValue(railAdapter),
      resolve: jest.fn().mockReturnValue({
        adapter: railAdapter,
        rail: PaymentRail.FIAT,
        usedFallback: false,
      }),
    };
    config = {
      get: jest.fn((_key: string, defaultValue: unknown) => defaultValue),
    };
    metrics = { recordPaymentTransition: jest.fn() };
    service = new PaymentsService(
      repository as any,
      railRegistry as any,
      config as any,
      metrics as any,
    );
  });

  describe('initiate', () => {
    it('rejects when the Idempotency-Key header is missing', async () => {
      await expect(service.initiate('user-1', '', makeDto())).rejects.toThrow(
        BadRequestException,
      );
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('routes a successful provider initiation through the per-rail breaker and progresses it to AWAITING_CONFIRMATION', async () => {
      repository.findOne.mockResolvedValueOnce(null); // no existing idempotency-key row
      repository.findOne.mockResolvedValueOnce(null); // booking is free

      const result = await service.initiate('user-1', 'key-1', makeDto());

      expect(result.status).toBe(PaymentStatus.AWAITING_CONFIRMATION);
      expect(result.providerReference).toBe('ref-1');
      expect(railAdapter.initiate).toHaveBeenCalledTimes(1);
      expect(repository.save).toHaveBeenCalledTimes(2);
    });

    it('stores the fallback rail and retains the requested rail in metadata', async () => {
      const fallbackAdapter = {
        initiate: jest
          .fn()
          .mockResolvedValue({ providerReference: 'fallback-ref' }),
      };
      railRegistry.resolve.mockReturnValue({
        adapter: fallbackAdapter,
        rail: PaymentRail.FIAT,
        usedFallback: true,
      });
      railRegistry.get.mockReturnValue(fallbackAdapter);
      repository.findOne.mockResolvedValueOnce(null);
      repository.findOne.mockResolvedValueOnce(null);

      const result = await service.initiate(
        'user-1',
        'key-fallback',
        makeDto({ rail: PaymentRail.STELLAR_CUSTODIAL }),
      );

      expect(result.rail).toBe(PaymentRail.FIAT);
      expect(result.metadata).toMatchObject({
        requestedRail: PaymentRail.STELLAR_CUSTODIAL,
      });
      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          rail: PaymentRail.FIAT,
          metadata: expect.objectContaining({
            requestedRail: PaymentRail.STELLAR_CUSTODIAL,
          }),
        }),
      );
      expect(fallbackAdapter.initiate).toHaveBeenCalledWith(
        expect.objectContaining({ rail: PaymentRail.FIAT }),
      );
      expect(railAdapter.initiate).not.toHaveBeenCalled();
    });

    it('replays a fallback payment against its originally requested rail', async () => {
      const existing = {
        id: 'p-fallback',
        userId: 'user-1',
        bookingId: 'booking-1',
        amount: 5000,
        currency: 'USD',
        rail: PaymentRail.FIAT,
        metadata: { requestedRail: PaymentRail.STELLAR_CUSTODIAL },
        status: PaymentStatus.AWAITING_CONFIRMATION,
      } as unknown as Payment;
      repository.findOne.mockResolvedValueOnce(existing);

      const result = await service.initiate(
        'user-1',
        'key-fallback',
        makeDto({ rail: PaymentRail.STELLAR_CUSTODIAL }),
      );

      expect(result).toBe(existing);
      expect(railRegistry.resolve).not.toHaveBeenCalled();
    });

    it('opens the rail breaker and returns 503 without retrying the provider', async () => {
      repository.findOne.mockResolvedValue(null);
      railAdapter.initiate.mockRejectedValue(new Error('provider unavailable'));

      for (let attempt = 0; attempt < 10; attempt += 1) {
        await expect(
          service.initiate(
            `user-${attempt}`,
            `key-${attempt}`,
            makeDto({ bookingId: `booking-${attempt}` }),
          ),
        ).rejects.toThrow('provider unavailable');
      }

      expect(railAdapter.initiate).toHaveBeenCalledTimes(10);

      await expect(
        service.initiate(
          'user-10',
          'key-10',
          makeDto({ bookingId: 'booking-10' }),
        ),
      ).rejects.toThrow(ServiceUnavailableException);
      expect(railAdapter.initiate).toHaveBeenCalledTimes(10);
    });

    it('replays the same Idempotency-Key and returns the original payment without creating a duplicate', async () => {
      const existing = {
        id: 'p-1',
        userId: 'user-1',
        bookingId: 'booking-1',
        amount: 5000,
        currency: 'USD',
        rail: PaymentRail.FIAT,
        status: PaymentStatus.AWAITING_CONFIRMATION,
      } as unknown as Payment;
      repository.findOne.mockResolvedValueOnce(existing);

      const result = await service.initiate('user-1', 'key-1', makeDto());

      expect(result).toBe(existing);
      expect(repository.save).not.toHaveBeenCalled();
      expect(railAdapter.initiate).not.toHaveBeenCalled();
    });

    it('re-attempts the provider when a stuck INITIATED payment is replayed', async () => {
      repository.findOne.mockResolvedValueOnce({
        id: 'p-1',
        userId: 'user-1',
        bookingId: 'booking-1',
        amount: 5000,
        currency: 'USD',
        rail: PaymentRail.FIAT,
        status: PaymentStatus.INITIATED,
        providerReference: null,
      } as unknown as Payment);

      const result = await service.initiate('user-1', 'key-1', makeDto());

      expect(railAdapter.initiate).toHaveBeenCalledTimes(1);
      expect(result.status).toBe(PaymentStatus.AWAITING_CONFIRMATION);
    });

    it('rejects when the same Idempotency-Key is replayed with a different payload', async () => {
      const existing = {
        id: 'p-1',
        userId: 'user-1',
        bookingId: 'booking-1',
        amount: 9999,
        currency: 'USD',
        rail: PaymentRail.FIAT,
        status: PaymentStatus.INITIATED,
      } as unknown as Payment;
      repository.findOne.mockResolvedValueOnce(existing);

      await expect(
        service.initiate('user-1', 'key-1', makeDto()),
      ).rejects.toThrow(UnprocessableEntityException);
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('rejects initiation when the booking already has a non-terminal payment', async () => {
      repository.findOne.mockResolvedValueOnce(null);
      repository.findOne.mockResolvedValueOnce({
        status: PaymentStatus.AWAITING_CONFIRMATION,
      } as unknown as Payment);

      await expect(
        service.initiate('user-1', 'key-1', makeDto()),
      ).rejects.toThrow(ConflictException);
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('rejects initiation when the booking already has a confirmed payment', async () => {
      repository.findOne.mockResolvedValueOnce(null);
      repository.findOne.mockResolvedValueOnce({
        status: PaymentStatus.CONFIRMED,
      } as unknown as Payment);

      await expect(
        service.initiate('user-1', 'key-1', makeDto()),
      ).rejects.toThrow(ConflictException);
    });

    it('resolves an Idempotency-Key race by returning the row the concurrent request created', async () => {
      const winner = {
        id: 'p-winner',
        userId: 'user-1',
        bookingId: 'booking-1',
        amount: 5000,
        currency: 'USD',
        rail: PaymentRail.FIAT,
        status: PaymentStatus.INITIATED,
      } as unknown as Payment;

      repository.findOne
        .mockResolvedValueOnce(null) // pre-check: no row yet
        .mockResolvedValueOnce(null) // booking free at pre-check time
        .mockResolvedValueOnce(winner); // recovery lookup after losing the insert race

      repository.save.mockRejectedValueOnce(
        uniqueViolation('uq_payments_user_id_idempotency_key'),
      );

      const result = await service.initiate('user-1', 'key-1', makeDto());

      expect(result).toBe(winner);
      expect(repository.save).toHaveBeenCalledTimes(1);
      expect(railAdapter.initiate).not.toHaveBeenCalled();
    });

    it('rejects a booking-level race with a conflict instead of creating a second row', async () => {
      repository.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      repository.save.mockRejectedValueOnce(
        uniqueViolation('uq_payments_booking_id_non_terminal'),
      );

      await expect(
        service.initiate('user-1', 'key-1', makeDto()),
      ).rejects.toThrow(ConflictException);
      expect(repository.save).toHaveBeenCalledTimes(1);
    });

    it('rethrows unrelated database errors', async () => {
      repository.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      repository.save.mockRejectedValueOnce(new Error('connection lost'));

      await expect(
        service.initiate('user-1', 'key-1', makeDto()),
      ).rejects.toThrow('connection lost');
    });
  });

  describe('transitionStatus', () => {
    it('allows a legal transition', () => {
      const payment = { status: PaymentStatus.INITIATED } as unknown as Payment;
      service.transitionStatus(payment, PaymentStatus.FAILED);
      expect(payment.status).toBe(PaymentStatus.FAILED);
    });

    it('throws on an illegal transition and leaves status untouched', () => {
      const payment = { status: PaymentStatus.INITIATED } as unknown as Payment;
      expect(() =>
        service.transitionStatus(payment, PaymentStatus.CONFIRMED),
      ).toThrow();
      expect(payment.status).toBe(PaymentStatus.INITIATED);
    });
  });

  describe('findOne', () => {
    it('throws NotFoundException when the payment does not exist', async () => {
      repository.findOne.mockResolvedValueOnce(null);
      await expect(
        service.findOne('missing', { id: 'user-1', role: UserRole.USER }),
      ).rejects.toThrow(NotFoundException);
    });

    it('allows the owner to view their own payment', async () => {
      repository.findOne.mockResolvedValueOnce({
        id: 'p-1',
        userId: 'user-1',
      } as unknown as Payment);
      await expect(
        service.findOne('p-1', { id: 'user-1', role: UserRole.USER }),
      ).resolves.toMatchObject({ id: 'p-1' });
    });

    it('allows an admin to view any payment', async () => {
      repository.findOne.mockResolvedValueOnce({
        id: 'p-1',
        userId: 'someone-else',
      } as unknown as Payment);
      await expect(
        service.findOne('p-1', { id: 'admin-1', role: UserRole.ADMIN }),
      ).resolves.toMatchObject({ id: 'p-1' });
    });

    it('forbids a non-owner, non-admin from viewing the payment', async () => {
      repository.findOne.mockResolvedValueOnce({
        id: 'p-1',
        userId: 'someone-else',
      } as unknown as Payment);
      await expect(
        service.findOne('p-1', { id: 'user-1', role: UserRole.USER }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('findAll', () => {
    it('scopes the query to the current user for non-admins', async () => {
      repository.find.mockResolvedValueOnce([]);
      await service.findAll({ id: 'user-1', role: UserRole.USER });
      expect(repository.find).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
      });
    });

    it('returns every payment for admins', async () => {
      repository.find.mockResolvedValueOnce([]);
      await service.findAll({ id: 'admin-1', role: UserRole.ADMIN });
      expect(repository.find).toHaveBeenCalledWith();
    });
  });
});

describe('PaymentsService.findAllPage date bounds', () => {
  it('treats a date-only `to` as the end of that day', async () => {
    const query: any = {};
    for (const method of ['orderBy', 'addOrderBy', 'take', 'andWhere', 'addSelect']) {
      query[method] = jest.fn(() => query);
    }
    query.getMany = jest.fn(async () => []);
    query.getRawAndEntities = jest.fn(async () => ({ entities: [], raw: [] }));
    const service = new PaymentsService(
      { createQueryBuilder: () => query } as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await service.findAllPage({ id: 'a', role: 'admin' } as any, { to: '2026-01-31' });

    expect(query.andWhere).toHaveBeenCalledWith('payment.createdAt <= :to', {
      to: new Date('2026-01-31T23:59:59.999Z'),
    });
  });
});
