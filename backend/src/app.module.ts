import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { BullModule } from '@nestjs/bull';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { PaymentsModule } from './payments/payments.module';
import { WalletsModule } from './wallets/wallets.module';
import { CreditsModule } from './credits/credits.module';
import { RetentionModule } from './retention/retention.module';
import { AdminAuditModule } from './admin-audit/admin-audit.module';
import { HealthModule } from './health/health.module';
import { MetricsModule } from './common/metrics.module';
import { MetricsController } from './common/metrics.controller';
import { CurrenciesController } from './common/currencies.controller';
import { RequestContextMiddleware } from './common/request-context.middleware';
import { RequestDurationInterceptor } from './common/request-duration.interceptor';
import { NoCacheInterceptor } from './common/no-cache.interceptor';
import { TracingMiddleware } from './common/tracing.middleware';
import {
  createThrottlerRedisClient,
  RedisThrottlerStorage,
} from './common/redis-throttler.storage';
import { buildTypeOrmOptions } from './database/typeorm-options';
import { validateEnv } from './config/env-validation';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    // Powers ReconciliationService's @Cron job (issue #1572).
    ScheduleModule.forRoot(),
    // Rate limiting (issue #1955): the default throttler storage keeps
    // counters in per-process memory, which multiplies the effective limit
    // by the replica count and resets counters on every deploy. Counters
    // now live in the same Redis instance Bull uses (REDIS_*), so every
    // replica shares one counter per client. A Redis outage fails open
    // (requests allowed, warning logged) and never blocks app boot.
    // Behind a proxy, set TRUST_PROXY so the counter is keyed on the real
    // client IP — see src/common/trust-proxy.ts.
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          {
            ttl: 60_000,
            limit: 100,
          },
        ],
        storage: new RedisThrottlerStorage(
          createThrottlerRedisClient({
            host: config.get<string>('REDIS_HOST', 'localhost'),
            port: config.get<number>('REDIS_PORT', 6379),
            password: config.get<string>('REDIS_PASSWORD') || undefined,
            db: config.get<number>('REDIS_DB', 0),
          }),
        ),
      }),
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      // ConfigModule has loaded .env into process.env by the time this runs.
      // The builder is shared with the migration CLI (database/data-source.ts).
      useFactory: () => ({
        ...buildTypeOrmOptions(process.env),
        autoLoadEntities: true,
      }),
    }),
    // Backs the Soroban escrow submission queue (issue #1574) — see
    // PaymentsModule — on the same Redis instance .env.example already
    // documents for Bull-backed background jobs. The queue is registered
    // regardless of SOROBAN_ENABLED (ioredis retries quietly in the
    // background if Redis isn't reachable rather than blocking app
    // startup); no job is ever added to it unless the Soroban rail is
    // actually enabled and something calls it.
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        redis: {
          host: config.get<string>('REDIS_HOST', 'localhost'),
          port: config.get<number>('REDIS_PORT', 6379),
          password: config.get<string>('REDIS_PASSWORD') || undefined,
          db: config.get<number>('REDIS_DB', 0),
        },
      }),
    }),
    AuthModule,
    PaymentsModule,
    WalletsModule,
    // Micropayment credit ledger, revenue splits and batch settlement
    // (issue #1575). Its own @Cron jobs ride the ScheduleModule above.
    CreditsModule,
    // Scheduled data-retention pruning (issue BE-144).
    RetentionModule,
    // Structured audit trail for admin actions (issue #1612). Consumed by
    // the payments and credits admin controllers; read via /admin/audit.
    AdminAuditModule,
    HealthModule,
    // Process-wide metrics registry shared with /metrics (issue #1948).
    MetricsModule,
  ],
  controllers: [AppController, MetricsController, CurrenciesController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: RequestDurationInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: NoCacheInterceptor,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // RequestContextMiddleware must run first so the tracing root span and
    // every downstream log prefix share the same request-id context.
    consumer.apply(RequestContextMiddleware, TracingMiddleware).forRoutes('*');
  }
}
