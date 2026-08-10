import request from 'supertest';

import { ContactFeedItem } from '../src/contacts/entities/contact-feed-item.entity';
import { Contact } from '../src/contacts/entities/contact.entity';
import { ImportJob } from '../src/imports/entities/import-job.entity';
import {
  buildCsv,
  createImportFixture,
  createTestContext,
  fakeJob,
  login,
  seedAccount,
  SeededAccount,
  TestContext,
  truncateAll,
  validRows,
} from './support/test-app';

/**
 * Requirement 3 & 5 — Background Processing and Progress.
 *
 * 120 rows against a chunk size of 50 means three chunks (50 / 50 / 20), which
 * exercises both the full-chunk path and the remainder flush.
 */
describe('Background import processing', () => {
  let ctx: TestContext;
  let seeded: SeededAccount;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(async () => {
    await truncateAll(ctx.dataSource);
    seeded = await seedAccount(ctx.dataSource);
  });

  it('imports every valid row and reaches completed', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(validRows(120)),
    );

    await ctx.processor.process(fakeJob(record.id));

    const updated = await ctx.dataSource
      .getRepository(ImportJob)
      .findOneOrFail({ where: { id: record.id } });

    expect(updated.status).toBe('completed');
    expect(updated.totalRows).toBe(120);
    expect(updated.processedRows).toBe(120);
    expect(updated.failedRows).toBe(0);
    expect(updated.lastRowNumber).toBe(120);
    expect(updated.startedAt).toBeInstanceOf(Date);
    expect(updated.completedAt).toBeInstanceOf(Date);
    expect(updated.failureMessage).toBeNull();

    expect(await ctx.dataSource.getRepository(Contact).count()).toBe(120);
  });

  it('creates contacts through the existing contact-creation flow', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(validRows(10)),
    );

    await ctx.processor.process(fakeJob(record.id));

    // Monica's CreateContact writes a feed item on every creation. One per
    // contact here is the evidence that the import went through the service
    // rather than inserting rows directly.
    expect(await ctx.dataSource.getRepository(ContactFeedItem).count()).toBe(10);

    const contact = await ctx.dataSource
      .getRepository(Contact)
      .findOneOrFail({ where: { firstName: 'Contact1' } });

    expect(contact.vaultId).toBe(seeded.vault.id);
    expect(contact.lastUpdatedAt).toBeInstanceOf(Date);
    expect(contact.importJobId).toBe(record.id);
    expect(contact.importRowNumber).toBe(1);
  });

  it('records progress as chunks commit, not only at the end', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(validRows(120)),
    );

    const repository = ctx.dataSource.getRepository(ImportJob);
    const snapshots: number[] = [];

    // Sample the counter after each chunk transaction commits.
    const originalTransaction = ctx.dataSource.transaction.bind(ctx.dataSource);
    // `transaction` is heavily overloaded; the cast keeps the spy readable
    // without reproducing all four signatures.
    const spy = jest.spyOn(ctx.dataSource, 'transaction').mockImplementation((
      (async (arg: never) => {
        const result = await originalTransaction(arg);
        const current = await repository.findOneOrFail({
          where: { id: record.id },
        });
        snapshots.push(current.processedRows);
        return result;
      }) as never
    ));

    await ctx.processor.process(fakeJob(record.id));
    spy.mockRestore();

    expect(snapshots).toEqual([50, 100, 120]);
  });

  it('exposes progress over the API without counting contacts', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(validRows(200)),
    );

    const token = await login(ctx.app, seeded.user.email);

    await ctx.processor.process(fakeJob(record.id));

    const response = await request(ctx.app.getHttpServer())
      .get(`/api/import/${record.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body.data).toMatchObject({
      id: record.id,
      filename: 'contacts.csv',
      total_rows: 200,
      processed_rows: 200,
      failed_rows: 0,
      status: 'completed',
      progress_pct: 100,
    });
    expect(response.body.data.started_at).toEqual(expect.any(String));
    expect(response.body.data.completed_at).toEqual(expect.any(String));

    // Progress must come from the record. Deleting every imported contact must
    // therefore not change what the endpoint reports.
    await ctx.dataSource.query('DELETE FROM contacts');

    const afterDeletion = await request(ctx.app.getHttpServer())
      .get(`/api/import/${record.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(afterDeletion.body.data.processed_rows).toBe(200);
    expect(afterDeletion.body.data.progress_pct).toBe(100);
  });

  it('refuses to expose an import belonging to another account', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(validRows(5)),
    );

    const stranger = await seedAccount(ctx.dataSource, 'stranger@test.dev');
    const strangerToken = await login(ctx.app, stranger.user.email);

    // 404 rather than 403: a 403 would confirm the id exists.
    await request(ctx.app.getHttpServer())
      .get(`/api/import/${record.id}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(404);
  });

  it('is a no-op when the same job is delivered after completion', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(validRows(10)),
    );

    await ctx.processor.process(fakeJob(record.id));
    await ctx.processor.process(fakeJob(record.id, 1));

    expect(await ctx.dataSource.getRepository(Contact).count()).toBe(10);
  });

  it('fails the import when a system-level error prevents completion', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(validRows(10)),
    );

    // Simulate the uploaded file disappearing between queueing and processing.
    await ctx.dataSource
      .getRepository(ImportJob)
      .update(record.id, { filePath: '/tmp/does-not-exist-at-all.csv' });

    // attemptsMade = 2 of 3 makes this the final attempt, so the failure is
    // recorded rather than left open for a retry.
    await expect(ctx.processor.process(fakeJob(record.id, 2))).rejects.toThrow();

    const updated = await ctx.dataSource
      .getRepository(ImportJob)
      .findOneOrFail({ where: { id: record.id } });

    expect(updated.status).toBe('failed');
    expect(updated.failureMessage).toContain('missing');
    expect(updated.completedAt).toBeInstanceOf(Date);
  });
});
