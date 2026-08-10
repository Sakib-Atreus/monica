import { Contact } from '../src/contacts/entities/contact.entity';
import { ImportJob } from '../src/imports/entities/import-job.entity';
import {
  buildCsv,
  createImportFixture,
  createTestContext,
  fakeJob,
  seedAccount,
  SeededAccount,
  TestContext,
  truncateAll,
  validRows,
} from './support/test-app';

/**
 * Requirement 6 — Basic Retry Safety.
 *
 * The scenario the assignment asks about is "the job crashes after creating a
 * contact but before updating the progress counter". These specs reproduce a
 * crash mid-run and then assert that the retry neither duplicates committed
 * contacts nor double-counts progress.
 */
describe('Retry safety and duplicate protection', () => {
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

  /** Crashes the run part-way through the Nth chunk transaction. */
  function crashOnChunk(nth: number) {
    const original = ctx.dataSource.transaction.bind(ctx.dataSource);
    let chunk = 0;

    // `transaction` is heavily overloaded; the cast keeps the spy readable
    // without reproducing all four signatures.
    return jest.spyOn(ctx.dataSource, 'transaction').mockImplementation((
      (async (arg: never) => {
        chunk += 1;

        if (chunk === nth) {
          throw new Error('Simulated worker crash mid-import');
        }

        return original(arg);
      }) as never
    ));
  }

  it('can be retried after partial processing without importing rows twice', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(validRows(120)),
    );
    const repository = ctx.dataSource.getRepository(ImportJob);

    // --- attempt 1: dies during the second chunk -------------------------
    const crash = crashOnChunk(2);
    await expect(ctx.processor.process(fakeJob(record.id, 0))).rejects.toThrow(
      'Simulated worker crash',
    );
    crash.mockRestore();

    const afterCrash = await repository.findOneOrFail({
      where: { id: record.id },
    });

    // Exactly one chunk committed. The uncommitted chunk left nothing behind:
    // no contacts, no counter movement, no checkpoint advance.
    expect(afterCrash.processedRows).toBe(50);
    expect(afterCrash.lastRowNumber).toBe(50);
    expect(await ctx.dataSource.getRepository(Contact).count()).toBe(50);

    // Not a terminal state — this attempt was not the last, so the record stays
    // open for the retry to resume.
    expect(afterCrash.status).toBe('processing');

    // --- attempt 2: the retry -------------------------------------------
    await ctx.processor.process(fakeJob(record.id, 1));

    const afterRetry = await repository.findOneOrFail({
      where: { id: record.id },
    });

    expect(afterRetry.status).toBe('completed');
    expect(afterRetry.processedRows).toBe(120);
    expect(afterRetry.failedRows).toBe(0);
    expect(afterRetry.lastRowNumber).toBe(120);

    // 120, not 170: the first 50 were not re-imported.
    expect(await ctx.dataSource.getRepository(Contact).count()).toBe(120);
  });

  it('leaves no duplicate rows behind after a retry', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(validRows(120)),
    );

    const crash = crashOnChunk(3);
    await expect(ctx.processor.process(fakeJob(record.id, 0))).rejects.toThrow();
    crash.mockRestore();

    await ctx.processor.process(fakeJob(record.id, 1));

    const duplicates = await ctx.dataSource.query(
      `SELECT import_row_number, COUNT(*) AS occurrences
         FROM contacts
        WHERE import_job_id = ?
        GROUP BY import_row_number
       HAVING occurrences > 1`,
      [record.id],
    );

    expect(duplicates).toEqual([]);

    const rowNumbers = await ctx.dataSource
      .getRepository(Contact)
      .find({ order: { importRowNumber: 'ASC' } });

    expect(rowNumbers).toHaveLength(120);
    expect(rowNumbers[0].importRowNumber).toBe(1);
    expect(rowNumbers[119].importRowNumber).toBe(120);
  });

  /**
   * The last line of defence, tested in isolation.
   *
   * The chunk transaction makes it impossible for the checkpoint to fall
   * behind the committed contacts, so this state should never occur in
   * practice. Forcing it proves the UNIQUE index on
   * `contacts (import_job_id, import_row_number)` still prevents duplicates
   * even if every layer above it were wrong.
   */
  it('cannot duplicate contacts even if the checkpoint is lost entirely', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(validRows(60)),
    );
    const repository = ctx.dataSource.getRepository(ImportJob);

    await ctx.processor.process(fakeJob(record.id));

    const completed = await repository.findOneOrFail({
      where: { id: record.id },
    });
    expect(completed.processedRows).toBe(60);

    // Rewind the checkpoint and reopen the import, as if the counters had
    // committed but the checkpoint had not.
    await repository.update(record.id, {
      lastRowNumber: 0,
      status: 'processing',
      completedAt: null,
    });

    await ctx.processor.process(fakeJob(record.id, 1));

    const afterReplay = await repository.findOneOrFail({
      where: { id: record.id },
    });

    // Every row is rejected by the unique index, recognised as already
    // imported, and therefore not counted a second time.
    expect(await ctx.dataSource.getRepository(Contact).count()).toBe(60);
    expect(afterReplay.processedRows).toBe(60);
    expect(afterReplay.failedRows).toBe(0);
    expect(afterReplay.status).toBe('completed');
  });

  it('refuses to resume when the uploaded file changed underneath it', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(validRows(120)),
    );

    const crash = crashOnChunk(2);
    await expect(ctx.processor.process(fakeJob(record.id, 0))).rejects.toThrow();
    crash.mockRestore();

    // Rewrite the file so row N no longer means what it meant on attempt 1.
    const { writeFile } = await import('node:fs/promises');
    await writeFile(record.filePath, buildCsv(validRows(120, 500)), 'utf8');

    // Resuming from a checkpoint would now import the wrong rows, so the job
    // fails loudly instead of silently corrupting the import.
    await expect(ctx.processor.process(fakeJob(record.id, 2))).rejects.toThrow(
      'changed on disk',
    );

    const failed = await ctx.dataSource
      .getRepository(ImportJob)
      .findOneOrFail({ where: { id: record.id } });

    expect(failed.status).toBe('failed');
    expect(failed.failureMessage).toContain('changed on disk');
  });
});
