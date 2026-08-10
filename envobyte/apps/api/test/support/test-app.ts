import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from 'bcryptjs';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { AppModule } from '../../src/app.module';
import { Account } from '../../src/accounts/entities/account.entity';
import { configureApp } from '../../src/bootstrap';
import { appConfig } from '../../src/config/configuration';
import { ImportProcessor } from '../../src/imports/import.processor';
import { IMPORT_QUEUE } from '../../src/imports/import.constants';
import { ImportJob } from '../../src/imports/entities/import-job.entity';
import { User } from '../../src/users/entities/user.entity';
import { Vault } from '../../src/vaults/entities/vault.entity';

export interface QueueMock {
  add: jest.SpyInstance;
}

export interface TestContext {
  app: INestApplication;
  dataSource: DataSource;
  processor: ImportProcessor;
  /**
   * Stand-in for the real BullMQ queue, so the initiation specs can assert
   * that a job was dispatched without a worker racing in and processing it —
   * the equivalent of Laravel's `Queue::fake()`.
   */
  queue: QueueMock;
  close: () => Promise<void>;
}

export async function createTestContext(): Promise<TestContext> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();

  const dataSource = app.get(DataSource);
  const processor = app.get(ImportProcessor);

  // The real queue is left in place — replacing the provider outright would
  // leave the BullMQ worker without a connection. Stubbing `add` is enough to
  // stop anything actually reaching the worker, so the specs drive the
  // processor themselves and stay deterministic.
  const realQueue = app.get<Queue>(getQueueToken(IMPORT_QUEUE));
  const add = jest
    .spyOn(realQueue, 'add')
    .mockResolvedValue({ id: 'stubbed-job' } as never);

  return {
    app,
    dataSource,
    processor,
    queue: { add },
    close: async () => {
      add.mockRestore();
      await app.close();
    },
  };
}

const TABLES = [
  'import_errors',
  'import_jobs',
  'contact_feed_items',
  'contacts',
  'vaults',
  'users',
  'accounts',
];

export async function truncateAll(dataSource: DataSource): Promise<void> {
  await dataSource.query('SET FOREIGN_KEY_CHECKS = 0');

  for (const table of TABLES) {
    await dataSource.query(`TRUNCATE TABLE \`${table}\``);
  }

  await dataSource.query('SET FOREIGN_KEY_CHECKS = 1');
}

export interface SeededAccount {
  account: Account;
  user: User;
  vault: Vault;
  password: string;
}

export async function seedAccount(
  dataSource: DataSource,
  email = 'importer@test.dev',
): Promise<SeededAccount> {
  const password = 'password';

  const account = await dataSource
    .getRepository(Account)
    .save({ name: `Account ${email}` });

  const user = await dataSource.getRepository(User).save({
    accountId: account.id,
    email,
    // Cheap cost factor: these are throwaway fixtures, not stored secrets.
    password: await hash(password, 4),
    firstName: 'Test',
    lastName: 'Importer',
    isAccountAdministrator: true,
  });

  const vault = await dataSource.getRepository(Vault).save({
    accountId: account.id,
    name: 'Personal',
  });

  return { account, user, vault, password };
}

export async function login(
  app: INestApplication,
  email: string,
  password = 'password',
): Promise<string> {
  const response = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({ email, password })
    .expect(200);

  return response.body.data.access_token;
}

export const CSV_COLUMNS = [
  'first_name',
  'last_name',
  'email',
  'phone',
  'gender',
  'birthdate',
] as const;

export type CsvFixtureRow = Partial<
  Record<(typeof CSV_COLUMNS)[number], string>
>;

/** Builds CSV text with a header row from a list of partial rows. */
export function buildCsv(rows: CsvFixtureRow[]): string {
  const header = CSV_COLUMNS.join(',');

  const body = rows.map((row) =>
    CSV_COLUMNS.map((column) => {
      const value = row[column] ?? '';
      return value.includes(',') ? `"${value}"` : value;
    }).join(','),
  );

  return [header, ...body].join('\n');
}

/** N valid rows, named so assertions can point at a specific one. */
export function validRows(count: number, offset = 0): CsvFixtureRow[] {
  return Array.from({ length: count }, (_unused, index) => {
    const n = offset + index + 1;

    return {
      first_name: `Contact${n}`,
      last_name: `Surname${n}`,
      email: `contact${n}@example.test`,
      phone: `+100000${n}`,
    };
  });
}

/**
 * Writes a CSV into the import storage directory and creates the matching
 * `import_jobs` row, exactly as the upload endpoint would.
 *
 * Used by the processing specs so they can drive the worker directly without
 * going through HTTP — the HTTP path has its own spec.
 */
export async function createImportFixture(
  dataSource: DataSource,
  seeded: SeededAccount,
  csv: string,
  filename = 'contacts.csv',
): Promise<ImportJob> {
  const directory = appConfig().imports.storagePath;
  await mkdir(directory, { recursive: true });

  const filePath = join(directory, `${randomUUID()}.csv`);
  await writeFile(filePath, csv, 'utf8');

  const { createHash } = await import('node:crypto');
  const fileHash = createHash('sha256').update(csv).digest('hex');

  return dataSource.getRepository(ImportJob).save({
    accountId: seeded.account.id,
    userId: seeded.user.id,
    vaultId: seeded.vault.id,
    filename,
    filePath,
    fileHash,
  });
}

/**
 * Minimal stand-in for a BullMQ Job. `attemptsMade` is what the processor uses
 * to decide whether a failure is final, so the retry spec sets it explicitly.
 */
export function fakeJob(importJobId: number, attemptsMade = 0) {
  return {
    data: { importJobId },
    attemptsMade,
    opts: { attempts: 3 },
  } as unknown as Parameters<ImportProcessor['process']>[0];
}
