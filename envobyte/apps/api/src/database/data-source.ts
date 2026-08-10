import { DataSource, DataSourceOptions } from 'typeorm';
import { join } from 'node:path';

import { appConfig } from '../config/configuration';
import { SnakeNamingStrategy } from './snake-naming.strategy';

/**
 * Single source of truth for the TypeORM connection, shared by the Nest module
 * and by the `typeorm` CLI (migrations).
 *
 * `synchronize` is never enabled — schema changes go through migrations only,
 * including in tests, so the suite exercises the real schema.
 */
export function buildDataSourceOptions(): DataSourceOptions {
  const config = appConfig();

  return {
    type: 'mysql',
    host: config.database.host,
    port: config.database.port,
    username: config.database.username,
    password: config.database.password,
    database: config.database.database,
    charset: 'utf8mb4',
    timezone: 'Z',
    synchronize: false,
    dropSchema: false,
    logging: process.env.DB_LOGGING === 'true',
    entities: [join(__dirname, '..', '**', '*.entity.{ts,js}')],
    migrations: [join(__dirname, 'migrations', '*.{ts,js}')],
    namingStrategy: new SnakeNamingStrategy(),
    // Contacts are created one row at a time inside a chunk transaction; a
    // small pool is plenty and keeps a runaway import from starving the API.
    extra: {
      connectionLimit: 10,
    },
  };
}

const dataSource = new DataSource(buildDataSourceOptions());

export default dataSource;
