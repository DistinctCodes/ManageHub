import 'dotenv/config';
import { DataSource } from 'typeorm';
import {
  buildTypeOrmOptions,
  MIGRATION_STATEMENT_TIMEOUT_MS,
} from './typeorm-options';

const options = buildTypeOrmOptions(process.env, MIGRATION_STATEMENT_TIMEOUT_MS);

export const DB_POOL_MIN = options.extra.min;
export const DB_POOL_MAX = options.extra.max;

export const AppDataSource = new DataSource({
  ...options,
  entities: [__dirname + '/../**/*.entity{.ts,.js}'],
  migrations: [__dirname + '/migrations/*{.ts,.js}'],
});
