import { buildDatabaseSslOptions } from './database-ssl';

/** Migrations may rewrite large tables, so the CLI gets a longer default. */
export const MIGRATION_STATEMENT_TIMEOUT_MS = 10 * 60_000;

/**
 * Connection options shared by the running app and the migration CLI, so the
 * two cannot drift apart again.
 */
export function buildTypeOrmOptions(
  env: NodeJS.ProcessEnv,
  defaultStatementTimeoutMs = 30_000,
) {
  const num = (value: string | undefined, fallback: number) =>
    value ? parseInt(value, 10) : fallback;

  return {
    type: 'postgres' as const,
    host: env.DATABASE_HOST,
    port: num(env.DATABASE_PORT, 5432),
    username: env.DATABASE_USERNAME,
    password: env.DATABASE_PASSWORD,
    database: env.DATABASE_NAME,
    synchronize: false,
    // TLS for managed Postgres (issue #1956).
    ssl: buildDatabaseSslOptions(env),
    extra: {
      min: num(env.DB_POOL_MIN, 2),
      max: num(env.DB_POOL_MAX, 10),
      connectionTimeoutMillis: num(env.DB_CONNECTION_TIMEOUT_MS, 10_000),
      idleTimeoutMillis: num(env.DB_IDLE_TIMEOUT_MS, 30_000),
      statement_timeout: num(env.DB_STATEMENT_TIMEOUT_MS, defaultStatementTimeoutMs),
    },
  };
}
