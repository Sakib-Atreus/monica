import { config as loadDotenv } from 'dotenv';
import { resolve } from 'node:path';

/**
 * Loads the right env file once, before anything reads process.env.
 *
 * The test suite runs against a separate schema, so `.env.test` is picked up
 * automatically when NODE_ENV=test. That keeps `pnpm test` a single command
 * with no extra setup, as the assignment requires.
 */
let loaded = false;

export function loadEnvironment(): void {
  if (loaded) {
    return;
  }

  const file = process.env.NODE_ENV === 'test' ? '.env.test' : '.env';
  loadDotenv({ path: resolve(process.cwd(), file) });
  loadDotenv({ path: resolve(process.cwd(), '../../', file) });

  loaded = true;
}

function required(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;

  if (value === undefined) {
    throw new Error(`Missing required environment variable: ${key}`);
  }

  return value;
}

function integer(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw === '') {
    return fallback;
  }

  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

export interface AppConfig {
  env: string;
  port: number;
  database: {
    host: string;
    port: number;
    username: string;
    password: string;
    database: string;
  };
  redis: {
    host: string;
    port: number;
  };
  jwt: {
    secret: string;
    expiresIn: string;
  };
  imports: {
    storagePath: string;
    maxFileSizeBytes: number;
    chunkSize: number;
  };
}

export function appConfig(): AppConfig {
  loadEnvironment();

  return {
    env: process.env.NODE_ENV ?? 'development',
    port: integer('API_PORT', 3333),
    database: {
      host: required('DB_HOST', '127.0.0.1'),
      port: integer('DB_PORT', 3307),
      username: required('DB_USERNAME', 'envobyte'),
      password: required('DB_PASSWORD', 'secret'),
      database: required('DB_DATABASE', 'envobyte_import'),
    },
    redis: {
      host: required('REDIS_HOST', '127.0.0.1'),
      port: integer('REDIS_PORT', 6380),
    },
    jwt: {
      secret: required('JWT_SECRET', 'change-me-in-production'),
      expiresIn: required('JWT_EXPIRES_IN', '7d'),
    },
    imports: {
      storagePath: resolve(
        process.cwd(),
        required('IMPORT_STORAGE_PATH', './storage/imports'),
      ),
      maxFileSizeBytes: integer('IMPORT_MAX_FILE_SIZE_BYTES', 10 * 1024 * 1024),
      // The assignment asks for "approximately 50 rows" per chunk. Kept
      // configurable so tests can shrink it and prove chunk boundaries.
      chunkSize: integer('IMPORT_CHUNK_SIZE', 50),
    },
  };
}
