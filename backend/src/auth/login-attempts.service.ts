import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

/**
 * #2224: per-account login lockout shared across replicas via Redis.
 * Fails open if Redis is unreachable. A locked account gets the same 401
 * body as a bad password.
 */
@Injectable()
export class LoginAttemptsService {
  private readonly maxAttempts = 5;
  private readonly lockSeconds = 15 * 60;
  private readonly redis: Redis;

  constructor(config: ConfigService) {
    this.redis = new Redis({
      host: config.get<string>('REDIS_HOST', 'localhost'),
      port: config.get<number>('REDIS_PORT', 6379),
      password: config.get<string>('REDIS_PASSWORD') || undefined,
      db: config.get<number>('REDIS_DB', 0),
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    this.redis.on('error', () => undefined);
  }

  private key(email: string): string {
    return `login-fail:${email.trim().toLowerCase()}`;
  }

  /** Runs `attempt`; counts failures, rejects while locked, resets on success. */
  async run<T>(email: string, attempt: () => Promise<T>): Promise<T> {
    const key = this.key(email);
    let count = 0;
    try {
      count = Number((await this.redis.get(key)) ?? 0);
    } catch {
      // fail open
    }
    if (count >= this.maxAttempts) {
      throw new UnauthorizedException('Invalid credentials');
    }
    try {
      const result = await attempt();
      await this.redis.del(key).catch(() => undefined);
      return result;
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        try {
          const n = await this.redis.incr(key);
          if (n === 1 || n >= this.maxAttempts) {
            await this.redis.expire(key, this.lockSeconds);
          }
        } catch {
          // fail open
        }
      }
      throw err;
    }
  }
}
