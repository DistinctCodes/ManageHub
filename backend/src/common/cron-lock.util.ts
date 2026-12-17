import type { DataSource } from 'typeorm';

/** Distinct advisory-lock keys, one per scheduled job (#2239). */
export const CRON_LOCK_KEYS = {
  retention: 7_302_391_001,
  reconciliation: 7_302_391_002,
} as const;

/**
 * Runs `fn` only if this replica wins a session-level Postgres advisory lock.
 * Lock and unlock use one dedicated connection (a pooled `ds.query` pair may
 * hit different connections). Other replicas skip the tick. Without a
 * datasource (unit tests) it just runs `fn`.
 */
export async function withCronLock<T>(
  ds: DataSource | undefined,
  key: number,
  fn: () => Promise<T>,
): Promise<T | undefined> {
  if (!ds || typeof ds.createQueryRunner !== 'function') return fn();
  const runner = ds.createQueryRunner();
  await runner.connect();
  try {
    const [{ locked }] = await runner.query(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [key],
    );
    if (!locked) return undefined;
    try {
      return await fn();
    } finally {
      await runner.query('SELECT pg_advisory_unlock($1)', [key]);
    }
  } finally {
    await runner.release();
  }
}
