import { resolveJwtExpiresIn } from '../common/ops-security.util';

/** #2223: JWT lifetime, read once from JWT_EXPIRES_IN (default 15m). */
export function jwtExpiresIn(): string {
  return resolveJwtExpiresIn();
}

/** Converts a jsonwebtoken-style duration ("900", "15m", "1h", "7d") to ms for the cookie maxAge. */
export function jwtExpiresInMs(value: string = jwtExpiresIn()): number {
  const m = /^(\d+)\s*(ms|s|m|h|d)?$/.exec(value);
  if (!m) return 15 * 60_000;
  const unit = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  return Number(m[1]) * (m[2] ? unit[m[2] as keyof typeof unit] : 1000);
}
