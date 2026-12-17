import { buildTypeOrmOptions, MIGRATION_STATEMENT_TIMEOUT_MS } from './typeorm-options';

describe('buildTypeOrmOptions', () => {
  it('applies the pool timeouts, with an overridable statement timeout', () => {
    expect(buildTypeOrmOptions({}).extra).toMatchObject({
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
    });
    expect(
      buildTypeOrmOptions({}, MIGRATION_STATEMENT_TIMEOUT_MS).extra.statement_timeout,
    ).toBe(MIGRATION_STATEMENT_TIMEOUT_MS);
  });
});
