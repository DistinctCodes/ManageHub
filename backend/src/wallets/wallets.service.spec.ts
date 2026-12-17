import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { WalletStatusView, WalletsService } from './wallets.service';
import { WalletAccount } from './entities/wallet-account.entity';
import { WalletKeyAccessLog } from './entities/wallet-key-access-log.entity';
import { WalletLedgerEntry } from './entities/wallet-ledger-entry.entity';
import { WalletLinkChallenge } from './entities/wallet-link-challenge.entity';
import { WalletCustodyType } from './enums/wallet-custody-type.enum';
import { WalletStatus } from './enums/wallet-status.enum';
import { buildWalletLinkMessage } from './link-message.util';

function uniqueViolation(constraint: string) {
  return Object.assign(
    new Error('duplicate key value violates unique constraint'),
    { code: '23505', constraint },
  );
}

function makeAccount(overrides: Partial<WalletAccount> = {}): WalletAccount {
  return {
    id: 'wallet-1',
    userId: 'user-1',
    address: 'GCUSTODIALADDRESSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    custodyType: WalletCustodyType.CUSTODIAL,
    status: WalletStatus.ACTIVE,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...overrides,
  } as WalletAccount;
}

function makeChallenge(
  overrides: Partial<WalletLinkChallenge> = {},
): WalletLinkChallenge {
  return {
    id: 'challenge-1',
    userId: 'user-1',
    nonce: 'nonce-1',
    expiresAt: new Date(Date.now() + 60_000),
    address: null,
    consumedAt: null,
    createdAt: new Date(),
    ...overrides,
  } as WalletLinkChallenge;
}

describe('WalletsService', () => {
  let walletAccountRepository: any;
  let ledgerRepository: any;
  let challengeRepository: any;
  let keyCustody: { provisionKeypair: jest.Mock; sign: jest.Mock };
  let config: { get: jest.Mock };
  let service: WalletsService;
  let transaction: jest.Mock;

  function build() {
    service = new WalletsService(
      walletAccountRepository,
      ledgerRepository,
      challengeRepository,
      keyCustody as any,
      config as any,
    );
  }

  beforeEach(() => {
    transaction = jest.fn(async (cb: (m: any) => unknown) => cb(undefined));
    walletAccountRepository = {
      findOne: jest.fn(),
      save: jest.fn(async (entity: any) => entity),
      manager: { transaction },
    };
    ledgerRepository = {
      createQueryBuilder: jest.fn(),
    };
    challengeRepository = {
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (entity: any) => ({ id: 'challenge-1', ...entity })),
    };
    keyCustody = {
      provisionKeypair: jest.fn().mockResolvedValue('GNEWLYPROVISIONEDADDR'),
      sign: jest.fn(),
    };
    config = { get: jest.fn().mockReturnValue(300) };
    build();
  });

  describe('provisionCustodialWallet', () => {
    it('returns the existing wallet without starting a transaction when already provisioned', async () => {
      const existing = makeAccount();
      walletAccountRepository.findOne.mockResolvedValueOnce(existing);

      const result = await service.provisionCustodialWallet('user-1');

      expect(result).toBe(existing);
      expect(transaction).not.toHaveBeenCalled();
      expect(keyCustody.provisionKeypair).not.toHaveBeenCalled();
    });

    it('revives a soft-deleted wallet instead of hitting the user uniqueness constraint', async () => {
      const existing = makeAccount({ deletedAt: new Date() });
      walletAccountRepository.findOne.mockResolvedValueOnce(existing);

      const result = await service.provisionCustodialWallet('user-1');

      expect(result).toBe(existing);
      expect(result.deletedAt).toBeNull();
      expect(walletAccountRepository.save).toHaveBeenCalledWith(existing);
      expect(transaction).not.toHaveBeenCalled();
      expect(keyCustody.provisionKeypair).not.toHaveBeenCalled();
    });

    it('creates a new active custodial wallet and provisions its key material', async () => {
      walletAccountRepository.findOne.mockResolvedValueOnce(null);
      let saved: any = null;
      const accountRepo = {
        create: jest.fn((data: any) => ({ ...data })),
        save: jest.fn(async (entity: any) => {
          saved = { id: saved?.id ?? 'wallet-1', ...entity };
          return saved;
        }),
      };
      const manager = { getRepository: jest.fn().mockReturnValue(accountRepo) };
      transaction.mockImplementationOnce(async (cb: (m: any) => unknown) =>
        cb(manager),
      );

      const result = await service.provisionCustodialWallet('user-1');

      expect(keyCustody.provisionKeypair).toHaveBeenCalledWith(
        'wallet-1',
        manager,
      );
      expect(result.status).toBe(WalletStatus.ACTIVE);
      expect(result.address).toBe('GNEWLYPROVISIONEDADDR');
      expect(result.custodyType).toBe(WalletCustodyType.CUSTODIAL);
    });

    it('recovers the winner instead of provisioning a second keypair when two requests race', async () => {
      const winner = makeAccount({ id: 'wallet-winner' });
      walletAccountRepository.findOne
        .mockResolvedValueOnce(null) // pre-check: not yet committed by the winner
        .mockResolvedValueOnce(winner); // recovery lookup after losing the insert

      const accountRepo = {
        create: jest.fn((data: any) => ({ ...data })),
        save: jest
          .fn()
          .mockRejectedValueOnce(uniqueViolation('uq_wallet_accounts_user_id')),
      };
      const manager = { getRepository: jest.fn().mockReturnValue(accountRepo) };
      transaction.mockImplementationOnce(async (cb: (m: any) => unknown) =>
        cb(manager),
      );

      const result = await service.provisionCustodialWallet('user-1');

      expect(result).toBe(winner);
      expect(keyCustody.provisionKeypair).not.toHaveBeenCalled();
    });

    /**
     * Issue #1702: the previous test above simulates the race by scripting
     * a single mocked rejection. This one actually fires several concurrent
     * `provisionCustodialWallet` calls through a small in-memory
     * WalletAccount table with the same two guarantees
     * `credits/testing/in-memory-ledger.ts` documents for the ledger's own
     * overdraft-race test: `transaction` serializes callbacks (standing in
     * for the DB's insert/row locking), and the (user_id) unique index is
     * enforced, raising the Postgres-shaped 23505 error the service
     * recovers from. Proves exactly one wallet is ever created, every
     * concurrent caller converges on it, and no caller ever sees the raw
     * database constraint exception.
     */
    it('lets exactly one of several concurrent provision requests for the same user create a wallet', async () => {
      const rows: any[] = [];
      let sequence = 0;
      let txQueue: Promise<unknown> = Promise.resolve();

      const accountRepo = {
        create: (data: any) => ({ ...data }),
        save: async (entity: any) => {
          if (!entity.id) {
            const clash = rows.find((row) => row.userId === entity.userId);
            if (clash) {
              const error: any = new Error(
                'duplicate key value violates unique constraint',
              );
              error.code = '23505';
              error.constraint = 'uq_wallet_accounts_user_id';
              throw error;
            }
            entity.id = `wallet-${++sequence}`;
          }
          const saved = { ...entity };
          const index = rows.findIndex((row) => row.id === saved.id);
          if (index >= 0) {
            rows[index] = saved;
          } else {
            rows.push(saved);
          }
          return { ...saved };
        },
      };
      walletAccountRepository.findOne = jest.fn(async ({ where }: any) => {
        const found = rows.find((row) => row.userId === where.userId);
        return found ? { ...found } : null;
      });
      const manager = { getRepository: () => accountRepo };
      transaction.mockImplementation(async (cb: (m: any) => unknown) => {
        const run = txQueue.then(() => cb(manager));
        txQueue = run.then(
          () => undefined,
          () => undefined,
        );
        return run;
      });
      keyCustody.provisionKeypair.mockImplementation(
        async (walletAccountId: string) => `GADDRESS-${walletAccountId}`,
      );

      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          service.provisionCustodialWallet('user-1'),
        ),
      );

      expect(new Set(results.map((account) => account.id)).size).toBe(1);
      expect(rows).toHaveLength(1);
      expect(keyCustody.provisionKeypair).toHaveBeenCalledTimes(1);
    });
  });

  describe('fundCustodialWallet', () => {
    function makeFundManager(account: WalletAccount | null) {
      const accountQueryBuilder = {
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn(async () => account),
      };
      const ledgerRepo = {
        create: jest.fn((data: any) => ({ ...data })),
        save: jest.fn(async (entity: any) => ({ id: 'entry-1', ...entity })),
      };
      const manager = {
        getRepository: jest.fn((entity: unknown) =>
          entity === WalletAccount
            ? { createQueryBuilder: jest.fn(() => accountQueryBuilder) }
            : ledgerRepo,
        ),
      };
      return { manager, ledgerRepo };
    }

    it('rejects a non-positive amount before touching the database', async () => {
      await expect(
        service.fundCustodialWallet('user-1', 0, 'top-up', 'admin-1'),
      ).rejects.toThrow(BadRequestException);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('rejects a missing reason', async () => {
      await expect(
        service.fundCustodialWallet('user-1', 100, '  ', 'admin-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects funding a wallet that does not exist', async () => {
      const { manager } = makeFundManager(null);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      await expect(
        service.fundCustodialWallet('user-1', 100, 'top-up', 'admin-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects funding a non-custodial (external) wallet directly', async () => {
      const { manager } = makeFundManager(
        makeAccount({ custodyType: WalletCustodyType.EXTERNAL }),
      );
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      await expect(
        service.fundCustodialWallet('user-1', 100, 'top-up', 'admin-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects funding a wallet that is not active', async () => {
      const { manager } = makeFundManager(
        makeAccount({ status: WalletStatus.PENDING }),
      );
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      await expect(
        service.fundCustodialWallet('user-1', 100, 'top-up', 'admin-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('records a CREDIT ledger entry for an active custodial wallet', async () => {
      const account = makeAccount();
      const { manager, ledgerRepo } = makeFundManager(account);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      const result = await service.fundCustodialWallet(
        'user-1',
        1_000_000,
        'admin top-up',
        'admin-1',
      );

      expect(result).toBe(account);
      expect(ledgerRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          walletAccountId: account.id,
          type: 'CREDIT',
          amount: 1_000_000,
          reason: 'admin top-up',
          actorId: 'admin-1',
        }),
      );
    });
  });

  describe('getWalletStatus', () => {
    function makeStatusManager(
      account: WalletAccount | null,
      balance: number,
      events: string[] = [],
    ) {
      const accountQueryBuilder: any = {
        setLock: jest.fn(() => {
          events.push('account-lock');
          return accountQueryBuilder;
        }),
        where: jest.fn(() => {
          events.push('account-where');
          return accountQueryBuilder;
        }),
        andWhere: jest.fn(() => accountQueryBuilder),
        getOne: jest.fn(async () => {
          events.push('account-read');
          return account;
        }),
      };
      const ledgerQueryBuilder: any = {
        select: jest.fn(() => ledgerQueryBuilder),
        where: jest.fn(() => ledgerQueryBuilder),
        getRawOne: jest.fn(async () => {
          events.push('ledger-aggregate');
          return { balance: String(balance) };
        }),
      };
      const accountRepository = {
        createQueryBuilder: jest.fn(() => accountQueryBuilder),
      };
      const ledgerRepository = {
        createQueryBuilder: jest.fn(() => ledgerQueryBuilder),
      };
      const manager = {
        getRepository: jest.fn((entity: unknown) =>
          entity === WalletAccount ? accountRepository : ledgerRepository,
        ),
      };
      return { manager, accountQueryBuilder, ledgerQueryBuilder };
    }

    it('reports an unprovisioned wallet as such, with a zero balance', async () => {
      const { manager } = makeStatusManager(null, 0);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      const status = await service.getWalletStatus('user-1');

      expect(status).toEqual({ account: null, balance: 0, currency: 'XLM' });
      expect(transaction).toHaveBeenCalledTimes(1);
    });

    it('reports a soft-deleted wallet as absent without reading its balance', async () => {
      // Soft-deleted accounts are filtered out by the query itself, so the
      // lookup yields no account and the ledger is never aggregated.
      const { manager, ledgerQueryBuilder } = makeStatusManager(null, 0);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      const status = await service.getWalletStatus('user-1');

      expect(status).toEqual({ account: null, balance: 0, currency: 'XLM' });
      expect(ledgerQueryBuilder.getRawOne).not.toHaveBeenCalled();
    });

    it('sums the ledger to compute the balance for a provisioned wallet', async () => {
      const account = makeAccount();
      const { manager, accountQueryBuilder, ledgerQueryBuilder } =
        makeStatusManager(account, 5000);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      const status = await service.getWalletStatus('user-1');

      expect(status).toEqual({ account, balance: 5000, currency: 'XLM' });
      expect(accountQueryBuilder.setLock).toHaveBeenCalledWith(
        'pessimistic_write',
      );
      expect(ledgerQueryBuilder.getRawOne).toHaveBeenCalledTimes(1);
    });

    it('serializes concurrent balance reads around an interleaved writer', async () => {
      const account = makeAccount();
      const events: string[] = [];
      let balance = 100;
      let releaseFirstAggregate!: () => void;
      let firstAggregateStarted!: () => void;
      const firstAggregateStartedPromise = new Promise<void>((resolve) => {
        firstAggregateStarted = resolve;
      });
      const firstAggregateRelease = new Promise<void>((resolve) => {
        releaseFirstAggregate = resolve;
      });
      const { manager, ledgerQueryBuilder } = makeStatusManager(
        account,
        balance,
        events,
      );
      ledgerQueryBuilder.getRawOne.mockImplementation(async () => {
        const snapshot = balance;
        events.push(`ledger-aggregate:${snapshot}`);
        const aggregateCount = events.filter((event) =>
          event.startsWith('ledger-aggregate:'),
        ).length;
        if (aggregateCount === 1) {
          firstAggregateStarted();
          await firstAggregateRelease;
        }
        return { balance: String(snapshot) };
      });

      let queue = Promise.resolve();
      const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
        const run = queue.then(work);
        queue = run.then(
          () => undefined,
          () => undefined,
        );
        return run;
      };
      transaction.mockImplementation((cb: any) => enqueue(() => cb(manager)));
      const interleaveWrite = () =>
        enqueue(async () => {
          events.push('writer-lock');
          balance = 200;
          events.push('writer-commit');
        });

      const first = service.getWalletStatus('user-1');
      await firstAggregateStartedPromise;
      const write = interleaveWrite();
      const second = service.getWalletStatus('user-1');
      releaseFirstAggregate();
      const [firstStatus, , secondStatus] = (await Promise.all([
        first,
        write,
        second,
      ])) as [WalletStatusView, unknown, WalletStatusView];

      expect(firstStatus.balance).toBe(100);
      expect(secondStatus.balance).toBe(200);
      expect(events).toEqual([
        'account-lock',
        'account-where',
        'account-read',
        'ledger-aggregate:100',
        'writer-lock',
        'writer-commit',
        'account-lock',
        'account-where',
        'account-read',
        'ledger-aggregate:200',
      ]);
      expect(transaction).toHaveBeenCalledTimes(2);
    });
  });

  describe('softDeleteWallet', () => {
    it('stamps deletedAt and appends an audit row without removing the account', async () => {
      const account = makeAccount();
      const accountRepository = {
        findOne: jest.fn().mockResolvedValue(account),
        save: jest.fn(async (entity: any) => entity),
        delete: jest.fn(),
      };
      const accessLogRepository = {
        create: jest.fn((data: any) => ({ ...data })),
        save: jest.fn(async (entity: any) => entity),
      };
      const manager = {
        getRepository: jest.fn((entity: unknown) =>
          entity === WalletKeyAccessLog
            ? accessLogRepository
            : accountRepository,
        ),
      };
      transaction.mockImplementationOnce(async (cb: (m: any) => unknown) =>
        cb(manager),
      );

      const result = await service.softDeleteWallet('user-1', 'account closed');

      expect(result.deletedAt).toEqual(expect.any(Date));
      expect(accountRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: account.id,
          deletedAt: expect.any(Date),
        }),
      );
      expect(accessLogRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          walletAccountId: account.id,
          reason: 'account closed',
          successful: true,
        }),
      );
      expect(accountRepository.delete).not.toHaveBeenCalled();
    });
  });

  describe('signPayload', () => {
    it('delegates to KeyCustodyService for an active custodial wallet', async () => {
      const account = makeAccount();
      walletAccountRepository.findOne.mockResolvedValueOnce(account);
      const signature = Buffer.from('sig');
      keyCustody.sign.mockResolvedValueOnce(signature);
      const payload = Buffer.from('tx-hash');

      const result = await service.signPayload(
        'user-1',
        payload,
        'escrow-create',
      );

      expect(result).toBe(signature);
      expect(keyCustody.sign).toHaveBeenCalledWith(
        account.id,
        payload,
        'SYSTEM',
        'escrow-create',
      );
    });

    it('rejects when the user has no custodial wallet', async () => {
      walletAccountRepository.findOne.mockResolvedValueOnce(null);

      await expect(
        service.signPayload('user-1', Buffer.from('x'), 'r'),
      ).rejects.toThrow(BadRequestException);
      expect(keyCustody.sign).not.toHaveBeenCalled();
    });

    it('rejects a soft-deleted wallet before it can sign', async () => {
      walletAccountRepository.findOne.mockResolvedValueOnce(
        makeAccount({ deletedAt: new Date() }),
      );

      await expect(
        service.signPayload('user-1', Buffer.from('x'), 'r'),
      ).rejects.toThrow(BadRequestException);
      expect(keyCustody.sign).not.toHaveBeenCalled();
    });

    it('rejects when the wallet is external, not custodial', async () => {
      walletAccountRepository.findOne.mockResolvedValueOnce(
        makeAccount({ custodyType: WalletCustodyType.EXTERNAL }),
      );

      await expect(
        service.signPayload('user-1', Buffer.from('x'), 'r'),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects when the custodial wallet is not active', async () => {
      walletAccountRepository.findOne.mockResolvedValueOnce(
        makeAccount({ status: WalletStatus.PENDING }),
      );

      await expect(
        service.signPayload('user-1', Buffer.from('x'), 'r'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('createLinkChallenge', () => {
    it('issues a nonce and the exact message to sign, with the configured TTL', async () => {
      config.get.mockReturnValue(120);
      const before = Date.now();

      const { nonce, expiresAt, message } =
        await service.createLinkChallenge('user-1');

      expect(nonce).toHaveLength(64); // 32 random bytes, hex-encoded
      expect(expiresAt.getTime()).toBeGreaterThanOrEqual(before + 120_000);
      expect(message).toBe(
        buildWalletLinkMessage({ userId: 'user-1', nonce, expiresAt }),
      );
      expect(message).toContain('ManageHub wallet link');
      expect(message).toContain('user:user-1');
      expect(message).toContain(`nonce:${nonce}`);
      expect(message).toContain(`expires:${expiresAt.toISOString()}`);
      expect(message).not.toContain('address:');
      expect(challengeRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          nonce,
          consumedAt: null,
          address: null,
        }),
      );
    });

    it('binds the challenge to the requested address and names it in the message', async () => {
      config.get.mockReturnValue(300);
      const keypair = Keypair.random();

      const { nonce, expiresAt, message } = await service.createLinkChallenge(
        'user-1',
        keypair.publicKey(),
      );

      expect(message).toBe(
        buildWalletLinkMessage({
          userId: 'user-1',
          address: keypair.publicKey(),
          nonce,
          expiresAt,
        }),
      );
      expect(message).toContain(`address:${keypair.publicKey()}`);
      expect(challengeRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ address: keypair.publicKey() }),
      );
    });

    it('rejects an invalid address before creating a challenge', async () => {
      await expect(
        service.createLinkChallenge('user-1', 'not-a-stellar-address'),
      ).rejects.toThrow(BadRequestException);
      expect(challengeRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('verifyAndLinkExternalWallet', () => {
    function makeLinkManager(
      challenge: WalletLinkChallenge | null,
      existingAccount: WalletAccount | null,
      accountSaveImpl?: jest.Mock,
    ) {
      const challengeQueryBuilder = {
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn(async () => challenge),
      };
      const challengeRepo = {
        createQueryBuilder: jest.fn(() => challengeQueryBuilder),
        save: jest.fn(async (entity: any) => entity),
      };
      const accountQueryBuilder = {
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn(async () => existingAccount),
      };
      const accountRepo = {
        createQueryBuilder: jest.fn(() => accountQueryBuilder),
        create: jest.fn((data: any) => ({ ...data })),
        save:
          accountSaveImpl ??
          jest.fn(async (entity: any) => ({ id: 'wallet-1', ...entity })),
      };
      const manager = {
        getRepository: jest.fn((entity: unknown) =>
          entity === WalletLinkChallenge ? challengeRepo : accountRepo,
        ),
      };
      return { manager, accountRepo, challengeRepo };
    }

    /** The message the service will rebuild for this challenge. */
    function messageFor(challenge: WalletLinkChallenge) {
      return buildWalletLinkMessage({
        userId: challenge.userId,
        address: challenge.address,
        nonce: challenge.nonce,
        expiresAt: challenge.expiresAt,
      });
    }

    function boundChallenge(keypair: Keypair) {
      return makeChallenge({ address: keypair.publicKey() });
    }

    it('rejects a non-Stellar address before starting a transaction', async () => {
      await expect(
        service.verifyAndLinkExternalWallet(
          'user-1',
          'nonce-1',
          'not-a-stellar-address',
          'sig',
        ),
      ).rejects.toThrow(BadRequestException);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('links a fresh external wallet given a valid signed message', async () => {
      const keypair = Keypair.random();
      const challenge = boundChallenge(keypair);
      const signature = keypair
        .sign(Buffer.from(messageFor(challenge), 'utf8'))
        .toString('base64');
      const { manager, accountRepo } = makeLinkManager(challenge, null);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      const result = await service.verifyAndLinkExternalWallet(
        'user-1',
        challenge.nonce,
        keypair.publicKey(),
        signature,
      );

      expect(result.custodyType).toBe(WalletCustodyType.EXTERNAL);
      expect(result.address).toBe(keypair.publicKey());
      expect(accountRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ custodyType: WalletCustodyType.EXTERNAL }),
      );
    });

    it('no longer links a wallet when the bare nonce is signed', async () => {
      const keypair = Keypair.random();
      const challenge = boundChallenge(keypair);
      const bareNonceSignature = keypair
        .sign(Buffer.from(challenge.nonce, 'utf8'))
        .toString('base64');
      const { manager, accountRepo } = makeLinkManager(challenge, null);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      await expect(
        service.verifyAndLinkExternalWallet(
          'user-1',
          challenge.nonce,
          keypair.publicKey(),
          bareNonceSignature,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(accountRepo.save).not.toHaveBeenCalled();
    });

    it('rejects a message signed for a different address', async () => {
      const signer = Keypair.random();
      const other = Keypair.random();
      const challenge = boundChallenge(signer);
      // The wallet signed the message naming a *different* address.
      const wrongAddressMessage = buildWalletLinkMessage({
        userId: challenge.userId,
        address: other.publicKey(),
        nonce: challenge.nonce,
        expiresAt: challenge.expiresAt,
      });
      const signature = signer
        .sign(Buffer.from(wrongAddressMessage, 'utf8'))
        .toString('base64');
      const { manager, accountRepo } = makeLinkManager(challenge, null);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      await expect(
        service.verifyAndLinkExternalWallet(
          'user-1',
          challenge.nonce,
          signer.publicKey(),
          signature,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(accountRepo.save).not.toHaveBeenCalled();
    });

    it('rejects a challenge issued for a different address without consuming it', async () => {
      const bound = Keypair.random();
      const attacker = Keypair.random();
      const challenge = boundChallenge(bound);
      const attackerMessage = buildWalletLinkMessage({
        userId: challenge.userId,
        address: attacker.publicKey(),
        nonce: challenge.nonce,
        expiresAt: challenge.expiresAt,
      });
      const signature = attacker
        .sign(Buffer.from(attackerMessage, 'utf8'))
        .toString('base64');
      const { manager, accountRepo } = makeLinkManager(challenge, null);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      await expect(
        service.verifyAndLinkExternalWallet(
          'user-1',
          challenge.nonce,
          attacker.publicKey(),
          signature,
        ),
      ).rejects.toThrow('different address');
      expect(challenge.consumedAt).toBeNull();
      expect(accountRepo.save).not.toHaveBeenCalled();
    });

    it('rejects a message signed for a different user', async () => {
      const keypair = Keypair.random();
      const challenge = boundChallenge(keypair);
      const wrongUserMessage = buildWalletLinkMessage({
        userId: 'someone-else',
        address: keypair.publicKey(),
        nonce: challenge.nonce,
        expiresAt: challenge.expiresAt,
      });
      const signature = keypair
        .sign(Buffer.from(wrongUserMessage, 'utf8'))
        .toString('base64');
      const { manager, accountRepo } = makeLinkManager(challenge, null);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      await expect(
        service.verifyAndLinkExternalWallet(
          'user-1',
          challenge.nonce,
          keypair.publicKey(),
          signature,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(accountRepo.save).not.toHaveBeenCalled();
    });

    it('upgrades an existing custodial wallet to external on link', async () => {
      const keypair = Keypair.random();
      const challenge = boundChallenge(keypair);
      const signature = keypair
        .sign(Buffer.from(messageFor(challenge), 'utf8'))
        .toString('base64');
      const existing = makeAccount({
        custodyType: WalletCustodyType.CUSTODIAL,
      });
      const { manager, accountRepo } = makeLinkManager(challenge, existing);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      const result = await service.verifyAndLinkExternalWallet(
        'user-1',
        challenge.nonce,
        keypair.publicKey(),
        signature,
      );

      expect(result.id).toBe(existing.id);
      expect(accountRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: existing.id,
          custodyType: WalletCustodyType.EXTERNAL,
          address: keypair.publicKey(),
        }),
      );
    });

    it('rejects an invalid signature without linking anything', async () => {
      const keypair = Keypair.random();
      const challenge = boundChallenge(keypair);
      const { manager, accountRepo } = makeLinkManager(challenge, null);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      await expect(
        service.verifyAndLinkExternalWallet(
          'user-1',
          challenge.nonce,
          keypair.publicKey(),
          Buffer.from('not-a-real-signature').toString('base64'),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(accountRepo.save).not.toHaveBeenCalled();
    });

    it('rejects a replayed (already-consumed) challenge', async () => {
      const keypair = Keypair.random();
      const challenge = boundChallenge(keypair);
      challenge.consumedAt = new Date();
      const signature = keypair
        .sign(Buffer.from(messageFor(challenge), 'utf8'))
        .toString('base64');
      const { manager, accountRepo } = makeLinkManager(challenge, null);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      await expect(
        service.verifyAndLinkExternalWallet(
          'user-1',
          challenge.nonce,
          keypair.publicKey(),
          signature,
        ),
      ).rejects.toThrow(ConflictException);
      expect(accountRepo.save).not.toHaveBeenCalled();
    });

    it('rejects an expired challenge', async () => {
      const keypair = Keypair.random();
      const challenge = makeChallenge({
        address: keypair.publicKey(),
        expiresAt: new Date(Date.now() - 1000),
      });
      const signature = keypair
        .sign(Buffer.from(messageFor(challenge), 'utf8'))
        .toString('base64');
      const { manager, accountRepo } = makeLinkManager(challenge, null);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      await expect(
        service.verifyAndLinkExternalWallet(
          'user-1',
          challenge.nonce,
          keypair.publicKey(),
          signature,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(accountRepo.save).not.toHaveBeenCalled();
    });

    it('rejects an address already claimed by another account', async () => {
      const keypair = Keypair.random();
      const challenge = boundChallenge(keypair);
      const signature = keypair
        .sign(Buffer.from(messageFor(challenge), 'utf8'))
        .toString('base64');
      const { manager } = makeLinkManager(
        challenge,
        null,
        jest
          .fn()
          .mockRejectedValueOnce(
            uniqueViolation('uq_wallet_accounts_external_address'),
          ),
      );
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      await expect(
        service.verifyAndLinkExternalWallet(
          'user-1',
          challenge.nonce,
          keypair.publicKey(),
          signature,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('is idempotent when re-linking the same already-linked address', async () => {
      const keypair = Keypair.random();
      const challenge = boundChallenge(keypair);
      const signature = keypair
        .sign(Buffer.from(messageFor(challenge), 'utf8'))
        .toString('base64');
      const existing = makeAccount({
        custodyType: WalletCustodyType.EXTERNAL,
        address: keypair.publicKey(),
      });
      const { manager, accountRepo } = makeLinkManager(challenge, existing);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      const result = await service.verifyAndLinkExternalWallet(
        'user-1',
        challenge.nonce,
        keypair.publicKey(),
        signature,
      );

      expect(result).toBe(existing);
      expect(accountRepo.save).not.toHaveBeenCalled();
    });

    it('rejects linking a second, different external wallet over an existing link', async () => {
      const keypair = Keypair.random();
      const challenge = boundChallenge(keypair);
      const signature = keypair
        .sign(Buffer.from(messageFor(challenge), 'utf8'))
        .toString('base64');
      const existing = makeAccount({
        custodyType: WalletCustodyType.EXTERNAL,
        address: 'GDIFFERENTEXTERNALADDRESSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      });
      const { manager, accountRepo } = makeLinkManager(challenge, existing);
      transaction.mockImplementationOnce((cb: any) => cb(manager));

      await expect(
        service.verifyAndLinkExternalWallet(
          'user-1',
          challenge.nonce,
          keypair.publicKey(),
          signature,
        ),
      ).rejects.toThrow(ConflictException);
      expect(accountRepo.save).not.toHaveBeenCalled();
    });
  });
});

describe('WalletsService provisioning and signature formats', () => {
  const build = (repository: any, keyCustody: any = {}) =>
    new WalletsService(repository, {} as any, {} as any, keyCustody, {} as any);

  it('replaces a deleted external wallet with a fresh custodial one', async () => {
    const repo = { count: async () => 0, save: async (a: any) => a };
    const service = build(
      {
        findOne: async () =>
          makeAccount({
            custodyType: WalletCustodyType.EXTERNAL,
            address: 'GEXTERNAL',
            deletedAt: new Date(),
          }),
        manager: {
          transaction: async (cb: any) => cb({ getRepository: () => repo }),
        },
      },
      { provisionKeypair: async () => 'GFRESH' },
    );

    const result = await service.provisionCustodialWallet('user-1');

    expect(result.custodyType).toBe(WalletCustodyType.CUSTODIAL);
    expect(result.address).toBe('GFRESH');
  });

  it('accepts a SEP-53 signed message', () => {
    const keypair = Keypair.random();
    const signature = keypair
      .sign(
        createHash('sha256').update('Stellar Signed Message:\nhello').digest(),
      )
      .toString('base64');

    expect(() =>
      (build({}) as any).verifySignature(keypair.publicKey(), 'hello', signature),
    ).not.toThrow();
  });
});
