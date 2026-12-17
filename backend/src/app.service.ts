import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import Redis from 'ioredis';
import { SorobanRailStatus } from './payments/soroban/soroban-rail-status';

@Injectable()
export class AppService implements OnModuleDestroy {
  private readonly logger = new Logger(AppService.name);
  private redisClient?: Redis;

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly sorobanRailStatus: SorobanRailStatus,
  ) {}

  async getHealth(): Promise<{
    status: 'ok' | 'degraded' | 'unhealthy';
    dependencies: {
      postgres: { status: 'up' | 'down' };
      redis: { status: 'up' | 'down' };
      soroban:
        | { status: 'disabled' | 'up' }
        | { status: 'down'; detail: string };
    };
  }> {
    const [postgres, redis] = await Promise.all([
      this.checkPostgres(),
      this.checkRedis(),
    ]);
    const soroban = this.sorobanRailStatus.getHealth();

    const dependencies = [postgres, redis, soroban];
    const failed = dependencies.filter((entry) => entry.status === 'down');
    const status =
      failed.length === 0
        ? 'ok'
        : failed.length === dependencies.length
          ? 'unhealthy'
          : 'degraded';

    return { status, dependencies: { postgres, redis, soroban } };
  }

  async onModuleDestroy(): Promise<void> {
    this.redisClient?.disconnect();
  }

  private async checkPostgres(): Promise<{ status: 'up' | 'down' }> {
    try {
      await this.dataSource.query('SELECT 1');
      return { status: 'up' };
    } catch (error) {
      this.logger.warn(
        `Postgres health check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { status: 'down' };
    }
  }

  private async checkRedis(): Promise<{ status: 'up' | 'down' }> {
    this.redisClient ??= new Redis({
      host: this.config.get<string>('REDIS_HOST', 'localhost'),
      port: this.config.get<number>('REDIS_PORT', 6379),
      password: this.config.get<string>('REDIS_PASSWORD') || undefined,
      db: this.config.get<number>('REDIS_DB', 0),
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });

    const client = this.redisClient;

    try {
      if (client.status === 'wait' || client.status === 'end') {
        await client.connect();
      }
      await client.ping();
      return { status: 'up' };
    } catch (error) {
      this.logger.warn(
        `Redis health check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { status: 'down' };
    }
  }
}
