import { validateEnv, JWT_SECRET_PLACEHOLDER } from './env-validation';

const VALID_SECRET = 'a'.repeat(32);

function validBase(): Record<string, unknown> {
  return {
    NODE_ENV: 'development',
    DATABASE_HOST: 'localhost',
    DATABASE_PORT: '5432',
    DATABASE_NAME: 'testdb',
    DATABASE_USERNAME: 'user',
    DATABASE_PASSWORD: 'pass',
    REDIS_HOST: 'localhost',
    REDIS_PORT: '6379',
    JWT_SECRET: VALID_SECRET,
  };
}

describe('validateEnv', () => {
  it('passes with all required variables set', () => {
    expect(() => validateEnv(validBase())).not.toThrow();
  });

  it('throws listing every missing variable', () => {
    const env = validBase();
    delete env['DATABASE_HOST'];
    delete env['REDIS_HOST'];
    expect(() => validateEnv(env)).toThrow(/DATABASE_HOST/);
    expect(() => validateEnv(env)).toThrow(/REDIS_HOST/);
  });

  it('throws when JWT_SECRET is the placeholder in production', () => {
    const env = { ...validBase(), NODE_ENV: 'production', JWT_SECRET: JWT_SECRET_PLACEHOLDER };
    expect(() => validateEnv(env)).toThrow(/placeholder/i);
  });

  it('throws when JWT_SECRET is the placeholder with no NODE_ENV set', () => {
    const env = validBase();
    delete env['NODE_ENV'];
    env['JWT_SECRET'] = JWT_SECRET_PLACEHOLDER;
    expect(() => validateEnv(env)).toThrow(/placeholder/i);
  });

  it('allows the placeholder secret in development', () => {
    const env = { ...validBase(), NODE_ENV: 'development', JWT_SECRET: JWT_SECRET_PLACEHOLDER };
    expect(() => validateEnv(env)).not.toThrow();
  });

  it('throws when JWT_SECRET is shorter than 32 bytes', () => {
    const env = { ...validBase(), JWT_SECRET: 'tooshort' };
    expect(() => validateEnv(env)).toThrow(/32 bytes/);
  });

  it('returns the env object unchanged on success', () => {
    const env = validBase();
    expect(validateEnv(env)).toBe(env);
  });
});
