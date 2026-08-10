import request from 'supertest';

import { Contact } from '../src/contacts/entities/contact.entity';
import { ImportJob } from '../src/imports/entities/import-job.entity';
import {
  buildCsv,
  createTestContext,
  login,
  seedAccount,
  TestContext,
  truncateAll,
  validRows,
} from './support/test-app';

/**
 * Requirement 1 — Import Initiation.
 *
 * The point of these assertions is not that a row appears in a table; it is
 * that the HTTP request does *no* import work. If any of this started parsing
 * the CSV inline, the last test here would fail.
 */
describe('POST /api/import', () => {
  let ctx: TestContext;
  let token: string;
  let vaultId: string;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(async () => {
    await truncateAll(ctx.dataSource);
    ctx.queue.add.mockClear();

    const seeded = await seedAccount(ctx.dataSource);
    vaultId = seeded.vault.id;
    token = await login(ctx.app, seeded.user.email);
  });

  it('rejects an unauthenticated request', async () => {
    await request(ctx.app.getHttpServer())
      .post('/api/import')
      .attach('file', Buffer.from(buildCsv(validRows(3))), {
        filename: 'contacts.csv',
        contentType: 'text/csv',
      })
      .expect(401);

    expect(ctx.queue.add).not.toHaveBeenCalled();
  });

  it('rejects a request with no file attached', async () => {
    const response = await request(ctx.app.getHttpServer())
      .post('/api/import')
      .set('Authorization', `Bearer ${token}`)
      .expect(422);

    expect(response.body.message).toContain('CSV file is required');
    expect(ctx.queue.add).not.toHaveBeenCalled();
  });

  it('rejects a file that is not a CSV', async () => {
    const response = await request(ctx.app.getHttpServer())
      .post('/api/import')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('this is not a csv'), {
        filename: 'notes.txt',
        contentType: 'text/plain',
      })
      .expect(422);

    expect(response.body.message).toContain('Only CSV files');
    expect(await ctx.dataSource.getRepository(ImportJob).count()).toBe(0);
    expect(ctx.queue.add).not.toHaveBeenCalled();
  });

  it('creates a pending import record and returns it', async () => {
    const response = await request(ctx.app.getHttpServer())
      .post('/api/import')
      .set('Authorization', `Bearer ${token}`)
      .field('vault_id', vaultId)
      .attach('file', Buffer.from(buildCsv(validRows(25))), {
        filename: 'contacts.csv',
        contentType: 'text/csv',
      })
      .expect(201);

    expect(response.body).toEqual({
      data: {
        id: expect.any(Number),
        filename: 'contacts.csv',
        total_rows: 0,
        processed_rows: 0,
        failed_rows: 0,
        status: 'pending',
        created_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
      },
    });

    const record = await ctx.dataSource
      .getRepository(ImportJob)
      .findOneOrFail({ where: { id: response.body.data.id } });

    expect(record.status).toBe('pending');
    expect(record.filename).toBe('contacts.csv');
    // The stored path must not be the client-supplied name.
    expect(record.filePath).not.toContain('contacts.csv');
    expect(record.fileHash).toHaveLength(64);
  });

  it('dispatches exactly one queued job, keyed by the import id', async () => {
    const response = await request(ctx.app.getHttpServer())
      .post('/api/import')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from(buildCsv(validRows(25))), {
        filename: 'contacts.csv',
        contentType: 'text/csv',
      })
      .expect(201);

    expect(ctx.queue.add).toHaveBeenCalledTimes(1);

    const [jobName, payload, options] = ctx.queue.add.mock.calls[0];

    expect(jobName).toBe('process-contact-import');
    expect(payload).toEqual({ importJobId: response.body.data.id });
    // Deterministic id: a duplicate dispatch collapses onto the same job.
    expect(options.jobId).toBe(`import-${response.body.data.id}`);
    expect(options.attempts).toBeGreaterThan(1);
  });

  it('does not process any contacts inside the HTTP request', async () => {
    await request(ctx.app.getHttpServer())
      .post('/api/import')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from(buildCsv(validRows(200))), {
        filename: 'contacts.csv',
        contentType: 'text/csv',
      })
      .expect(201);

    // 200 rows were uploaded. If the request had done the work, this would not
    // be zero — this single assertion is what proves the work is deferred.
    expect(await ctx.dataSource.getRepository(Contact).count()).toBe(0);

    const record = await ctx.dataSource.getRepository(ImportJob).findOneOrFail({
      where: {},
      order: { id: 'DESC' },
    });

    expect(record.totalRows).toBe(0);
    expect(record.processedRows).toBe(0);
    expect(record.startedAt).toBeNull();
  });

  it('detects a re-upload of an identical file', async () => {
    const csv = buildCsv(validRows(10));

    await request(ctx.app.getHttpServer())
      .post('/api/import')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from(csv), {
        filename: 'contacts.csv',
        contentType: 'text/csv',
      })
      .expect(201);

    const duplicate = await request(ctx.app.getHttpServer())
      .post('/api/import')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from(csv), {
        filename: 'contacts-again.csv',
        contentType: 'text/csv',
      })
      .expect(409);

    expect(duplicate.body.existing_import_id).toEqual(expect.any(Number));

    // ...and the override still works.
    await request(ctx.app.getHttpServer())
      .post('/api/import')
      .set('Authorization', `Bearer ${token}`)
      .field('force', 'true')
      .attach('file', Buffer.from(csv), {
        filename: 'contacts-again.csv',
        contentType: 'text/csv',
      })
      .expect(201);
  });
});
