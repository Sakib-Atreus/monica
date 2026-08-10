import { IMPORT_STATUS } from '@envobyte/shared';

import { ImportJob } from '../entities/import-job.entity';
import { serializeImportProgress } from './import-job.serializer';

function buildJob(overrides: Partial<ImportJob> = {}): ImportJob {
  return {
    id: 1,
    filename: 'contacts.csv',
    totalRows: 0,
    processedRows: 0,
    failedRows: 0,
    status: IMPORT_STATUS.PENDING,
    startedAt: null,
    completedAt: null,
    failureMessage: null,
    ...overrides,
  } as ImportJob;
}

describe('serializeImportProgress', () => {
  it('reports 0% before the file has been counted', () => {
    // total_rows is 0 until the worker's counting pass finishes; a percentage
    // derived from it would be a division by zero.
    const result = serializeImportProgress(buildJob());

    expect(result.progress_pct).toBe(0);
  });

  it('floors the percentage rather than rounding up', () => {
    // 319/500 is 63.8%. Rounding would report 64% while 181 rows are still
    // outstanding; flooring never overstates progress.
    const result = serializeImportProgress(
      buildJob({ totalRows: 500, processedRows: 319 }),
    );

    expect(result.progress_pct).toBe(63);
  });

  it('matches the example in the specification', () => {
    const result = serializeImportProgress(
      buildJob({
        totalRows: 500,
        processedRows: 320,
        failedRows: 2,
        status: IMPORT_STATUS.PROCESSING,
        startedAt: new Date('2026-06-03T12:00:05.000Z'),
      }),
    );

    expect(result).toMatchObject({
      total_rows: 500,
      processed_rows: 320,
      failed_rows: 2,
      status: 'processing',
      progress_pct: 64,
      started_at: '2026-06-03T12:00:05Z',
      completed_at: null,
    });
  });

  it('never exceeds 100% if counters overshoot', () => {
    const result = serializeImportProgress(
      buildJob({ totalRows: 10, processedRows: 12 }),
    );

    expect(result.progress_pct).toBe(100);
  });
});
