import { EntityManager } from 'typeorm';

export interface ExtraRetentionCounts {
  walletLinkChallenges: number;
  paymentWebhookDeadLetters: number;
  paymentConfirmationEvents: number;
}

/** #2238: tables pruned in addition to access log / usage events. Windows reuse the main cutoff. */
const EXTRA_TARGETS: ReadonlyArray<{
  key: keyof ExtraRetentionCounts;
  table: string;
  where: string;
}> = [
  {
    key: 'walletLinkChallenges',
    table: 'wallet_link_challenges',
    // expired or consumed challenges older than the cutoff
    where: 'created_at < $1 AND (consumed_at IS NOT NULL OR expires_at < NOW())',
  },
  {
    key: 'paymentWebhookDeadLetters',
    table: 'payment_webhook_dead_letters',
    // only entries an operator has already reviewed
    where: 'created_at < $1 AND reviewed = true',
  },
  {
    key: 'paymentConfirmationEvents',
    table: 'payment_confirmation_events',
    where: 'created_at < $1',
  },
];

export async function pruneExtraRetentionTables(
  manager: EntityManager,
  cutoff: Date,
  batchSize: number,
  dryRun: boolean,
): Promise<ExtraRetentionCounts> {
  const counts: ExtraRetentionCounts = {
    walletLinkChallenges: 0,
    paymentWebhookDeadLetters: 0,
    paymentConfirmationEvents: 0,
  };
  for (const target of EXTRA_TARGETS) {
    if (dryRun) {
      const rows = await manager.query(
        `SELECT COUNT(*)::int AS n FROM ${target.table} WHERE ${target.where}`,
        [cutoff],
      );
      counts[target.key] = Number(rows?.[0]?.n ?? 0);
      continue;
    }
    for (;;) {
      const rows = await manager.query(
        `DELETE FROM ${target.table} WHERE id IN (SELECT id FROM ${target.table} WHERE ${target.where} ORDER BY id LIMIT ${Math.floor(batchSize)}) RETURNING id`,
        [cutoff],
      );
      const n = Array.isArray(rows) ? rows.length : 0;
      counts[target.key] += n;
      if (n < batchSize) break;
    }
  }
  return counts;
}
