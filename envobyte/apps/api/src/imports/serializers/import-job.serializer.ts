import {
  calculateProgressPct,
  ImportCreatedResponse,
  ImportErrorResponse,
  ImportProgressResponse,
} from '@envobyte/shared';

import { ImportError } from '../entities/import-error.entity';
import { ImportJob } from '../entities/import-job.entity';

/** `2026-06-03T12:00:00Z` rather than `...T12:00:00.000Z`. */
function toIso(date: Date | null | undefined): string | null {
  if (!date) {
    return null;
  }

  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Response for POST /api/import.
 *
 * Progress is deliberately absent here: at creation time the file has not been
 * read, so `total_rows` is 0 and a percentage would be meaningless.
 */
export function serializeCreatedImport(job: ImportJob): ImportCreatedResponse {
  return {
    id: job.id,
    filename: job.filename,
    total_rows: job.totalRows,
    processed_rows: job.processedRows,
    failed_rows: job.failedRows,
    status: job.status,
    created_at: toIso(job.createdAt) as string,
  };
}

/**
 * Response for GET /api/import/:id.
 *
 * `progress_pct` is computed from the import record's own counters. It never
 * counts contact rows — the assignment forbids it, and counting would also go
 * wrong the moment an imported contact is deleted.
 */
export function serializeImportProgress(job: ImportJob): ImportProgressResponse {
  return {
    id: job.id,
    filename: job.filename,
    total_rows: job.totalRows,
    processed_rows: job.processedRows,
    failed_rows: job.failedRows,
    status: job.status,
    progress_pct: calculateProgressPct(job.totalRows, job.processedRows),
    started_at: toIso(job.startedAt),
    completed_at: toIso(job.completedAt),
    failure_message: job.failureMessage,
  };
}

export function serializeImportError(error: ImportError): ImportErrorResponse {
  return {
    row_number: error.rowNumber,
    column_name: error.columnName,
    error_message: error.errorMessage,
  };
}
