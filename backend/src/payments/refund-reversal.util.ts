import { EntityManager } from 'typeorm';
import { LedgerAccount } from '../credits/entities/ledger-account.entity';
import { LedgerEntry } from '../credits/entities/ledger-entry.entity';
import { LedgerTransaction } from '../credits/entities/ledger-transaction.entity';
import { LedgerEntryDirection } from '../credits/enums/ledger-entry-direction.enum';
import { LedgerTransactionKind } from '../credits/enums/ledger-transaction-kind.enum';

/** Largest-remainder split of `target` across `weights` (sums exactly to target). */
function allocateProportionally(weights: number[], target: number): number[] {
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (total <= 0) return weights.map(() => 0);
  const shares = weights.map((w) => Math.floor((w * target) / total));
  const order = weights
    .map((w, index) => ({ index, rem: (w * target) % total }))
    .sort((a, b) => b.rem - a.rem || a.index - b.index);
  let leftover = target - shares.reduce((sum, s) => sum + s, 0);
  for (const { index } of order) {
    if (leftover <= 0) break;
    shares[index] += 1;
    leftover -= 1;
  }
  return shares;
}

/**
 * Issue #2243: posts compensating ledger transactions that undo the credit
 * top-up / revenue split a payment created, in proportion to the refunded
 * amount. Runs inside the caller's transaction (the refund booking), and is
 * idempotent on the refund id via the unique ledger transaction reference.
 */
export async function reverseCreditsForRefund(
  manager: EntityManager,
  input: {
    paymentId: string;
    refundId: string;
    refundAmount: number;
    paymentAmount: number;
  },
): Promise<void> {
  const originals = [
    `top-up:payment:${input.paymentId}`,
    `payment-split:${input.paymentId}`,
  ];
  for (const originalReference of originals) {
    const original = await manager
      .getRepository(LedgerTransaction)
      .findOne({ where: { reference: originalReference } });
    if (!original) continue;

    const reference = `refund-reversal:${input.refundId}:${originalReference}`;
    const done = await manager
      .getRepository(LedgerTransaction)
      .findOne({ where: { reference } });
    if (done) continue;

    const target = Math.round(
      (input.refundAmount * original.amount) / input.paymentAmount,
    );
    if (target <= 0) continue;

    const entries = await manager
      .getRepository(LedgerEntry)
      .find({ where: { transactionId: original.id } });
    const legs: {
      accountId: string;
      direction: LedgerEntryDirection;
      amount: number;
    }[] = [];
    for (const side of [LedgerEntryDirection.DEBIT, LedgerEntryDirection.CREDIT]) {
      const sideEntries = entries.filter((e) => e.direction === side);
      const amounts = allocateProportionally(
        sideEntries.map((e) => e.amount),
        target,
      );
      sideEntries.forEach((e, i) => {
        if (amounts[i] > 0) {
          legs.push({
            accountId: e.accountId,
            direction:
              side === LedgerEntryDirection.DEBIT
                ? LedgerEntryDirection.CREDIT
                : LedgerEntryDirection.DEBIT,
            amount: amounts[i],
          });
        }
      });
    }

    const reversal = await manager.getRepository(LedgerTransaction).save(
      manager.getRepository(LedgerTransaction).create({
        kind: LedgerTransactionKind.REVERSAL,
        reference,
        currency: original.currency,
        amount: target,
        description: `Reversal of ${originalReference} for refund ${input.refundId}`,
        metadata: { paymentId: input.paymentId, refundId: input.refundId },
        actorId: null,
      }),
    );
    const entryRepository = manager.getRepository(LedgerEntry);
    await entryRepository.save(
      legs.map((leg) =>
        entryRepository.create({
          transactionId: reversal.id,
          accountId: leg.accountId,
          direction: leg.direction,
          amount: leg.amount,
          currency: original.currency,
          settlementBatchId: null,
          settledAt: null,
        }),
      ),
    );
    for (const leg of legs) {
      await manager.increment(
        LedgerAccount,
        { id: leg.accountId },
        'balance',
        leg.direction === LedgerEntryDirection.CREDIT
          ? leg.amount
          : -leg.amount,
      );
    }
  }
}
