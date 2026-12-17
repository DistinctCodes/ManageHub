import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { setupSwagger } from './common/swagger';
import { AllExceptionsFilter } from './common/http-exception.filter';
import { CORS_EXPOSED_HEADERS } from './common/cors-exposed-headers';
import { isOriginAllowed, resolveAllowedOrigins } from './common/cors';
import { CORS_METHODS } from './common/cors-methods';
import { WsCorsIoAdapter } from './common/ws-cors.io-adapter';
import {
  GracefulShutdownServer,
  installGracefulShutdown,
  resolveGracefulShutdownTimeout,
} from './common/graceful-shutdown';
import { HttpLoggingInterceptor } from './common/http-logging.interceptor';
import { NextFunction, Request, Response, json, urlencoded } from 'express';
import * as cookieParser from 'cookie-parser';
import { initTracing } from './common/tracing';
import { StructuredLoggerService } from './common/structured-logger.service';
import { StructuredRequestLoggerMiddleware } from './common/structured-request-logger.middleware';
import { resolveTrustProxy } from './common/trust-proxy';

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

async function bootstrap() {
  initTracing();

  /**
   * Production deployments use newline-delimited JSON logs so they can be
   * indexed directly by a log aggregator. LOG_JSON=true is an explicit
   * override for other environments; development keeps Nest's readable logger.
   */
  const structuredLoggingEnabled =
    process.env.NODE_ENV === 'production' || process.env.LOG_JSON === 'true';
  const structuredLogger = structuredLoggingEnabled
    ? new StructuredLoggerService()
    : undefined;
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    bodyParser: false,
    ...(structuredLogger ? { logger: structuredLogger } : {}),
  });

  if (structuredLoggingEnabled) {
    const requestLogger = new StructuredRequestLoggerMiddleware();
    app.use((req, res, next) => requestLogger.use(req, res, next));
  }

  // The websocket gateway must share the HTTP API's CORS_ORIGINS allowlist
  // (issue #1943). The IoAdapter is installed here, after ConfigModule has
  // loaded `.env` but before app.init() discovers gateways — setting it in
  // an onModuleInit hook would be too late because Nest connects gateways in
  // registerWsModule(), which runs before lifecycle hooks.
  app.useWebSocketAdapter(new WsCorsIoAdapter(app, app.get(ConfigService)));

  // Behind a reverse proxy/load balancer, TRUST_PROXY makes Express take the
  // client IP from X-Forwarded-For so the shared (Redis) rate limiter keys
  // on the real client instead of the proxy (issue #1955).
  app.set('trust proxy', resolveTrustProxy(process.env));

  const requestBodyLimit = process.env.REQUEST_BODY_LIMIT ?? '1mb';
  const captureRawBody = (req: Request, _res: Response, buf: Buffer): void => {
    (req as RawBodyRequest).rawBody = Buffer.from(buf);
  };

  /**
   * Nest's implicit body parsers have no configured request-size bound, so
   * register both parsers explicitly. The verify callback preserves the exact
   * bytes for webhook HMAC verification while REQUEST_BODY_LIMIT caps memory.
   */
  app.use(json({ limit: requestBodyLimit, verify: captureRawBody }));
  app.use(
    urlencoded({
      extended: true,
      limit: requestBodyLimit,
      verify: captureRawBody,
    }),
  );

  // The JwtAuthGuard reads `request.cookies.accessToken`, so the cookie
  // parser must run before the guard. Without it, cookie-based auth silently
  // fails and only the bearer-token path works (issue #1953).
  app.use(cookieParser());

  /**
   * Replaces the previously hand-rolled security-headers block (issue
   * #1961) with helmet. Everything except the Swagger UI is served with
   * helmet's full default set (including a CSP); /api/docs opts out of the
   * CSP only, because Swagger UI relies on inline scripts and styles that a
   * strict default-src 'self' policy would block. No other header is
   * relaxed, so the docs page keeps the rest of the hardening.
   */
  const defaultSecurityHeaders = helmet();
  const docsSecurityHeaders = helmet({ contentSecurityPolicy: false });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/docs')) {
      docsSecurityHeaders(req, res, next);
      return;
    }
    defaultSecurityHeaders(req, res, next);
  });

  app.disable('x-powered-by');

  app.useGlobalInterceptors(new HttpLoggingInterceptor());

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  const logger = new Logger('Bootstrap');
  const allowedOrigins = resolveAllowedOrigins(process.env);
  if (process.env.NODE_ENV === 'production' && allowedOrigins.length === 0) {
    logger.warn(
      'CORS_ORIGINS is unset or empty in production; all cross-origin requests will be denied.',
    );
  }

  app.enableCors({
    origin: (origin, callback) => {
      if (isOriginAllowed(origin, allowedOrigins)) {
        callback(null, true);
        return;
      }

      const rejection = `CORS origin "${origin}" is not allowlisted`;
      logger.warn(rejection);
      callback(new Error(rejection), false);
    },
    credentials: true,
    methods: CORS_METHODS,
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'X-Payment-Signature',
      'X-Request-Id',
      'X-Correlation-Id',
    ],
    exposedHeaders: CORS_EXPOSED_HEADERS,
  });

  // Swagger is a development tool and is off in production unless
  // SWAGGER_ENABLED=true; see src/common/swagger.ts (issue #1951).
  setupSwagger(app);

  const port = process.env.PORT ?? 6100;
  await app.listen(port);

  const server = app.getHttpServer() as GracefulShutdownServer;
  installGracefulShutdown({
    app,
    server,
    logger,
    timeoutMs: resolveGracefulShutdownTimeout(
      process.env.GRACEFUL_SHUTDOWN_TIMEOUT_MS,
    ),
  });
}
bootstrap();
