/**
 * Startup environment validation (#2235).
 *
 * ConfigModule.forRoot passes the full process.env object through this
 * function before the application boots. Any missing or unsafe value throws
 * synchronously so the process exits with a clear message rather than
 * failing silently on the first JWT sign or database connection attempt.
 */

export const JWT_SECRET_PLACEHOLDER = 'your_jwt_secret_here';
const JWT_SECRET_MIN_BYTES = 32;

const REQUIRED_VARS = [
  'DATABASE_HOST',
  'DATABASE_PORT',
  'DATABASE_NAME',
  'DATABASE_USERNAME',
  'DATABASE_PASSWORD',
  'REDIS_HOST',
  'REDIS_PORT',
  'JWT_SECRET',
] as const;

export function validateEnv(env: Record<string, unknown>): Record<string, unknown> {
  const missing: string[] = [];

  for (const key of REQUIRED_VARS) {
    const value = env[key];
    if (value === undefined || value === null || String(value).trim() === '') {
      missing.push(key);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}. ` +
        'Copy .env.example to .env.local and fill in every required value.',
    );
  }

  const jwtSecret = String(env['JWT_SECRET']);
  const isProduction = String(env['NODE_ENV'] ?? '').toLowerCase() === 'production';
  const noNodeEnv = env['NODE_ENV'] === undefined;

  if (isProduction || noNodeEnv) {
    if (jwtSecret === JWT_SECRET_PLACEHOLDER) {
      throw new Error(
        'JWT_SECRET is still the example placeholder value. ' +
          "Generate a secret of at least 32 bytes: " +
          "node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
      );
    }
  }

  if (Buffer.byteLength(jwtSecret, 'utf8') < JWT_SECRET_MIN_BYTES) {
    throw new Error(
      `JWT_SECRET must be at least ${JWT_SECRET_MIN_BYTES} bytes. ` +
        `The current value is ${Buffer.byteLength(jwtSecret, 'utf8')} bytes.`,
    );
  }

  return env;
}
