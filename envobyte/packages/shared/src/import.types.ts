import type { ImportStatus } from './import-status';

/** Shape returned by POST /api/import (201). */
export interface ImportCreatedResponse {
  id: number;
  filename: string;
  total_rows: number;
  processed_rows: number;
  failed_rows: number;
  status: ImportStatus;
  created_at: string;
}

/** Shape returned by GET /api/import/:id (200). */
export interface ImportProgressResponse {
  id: number;
  filename: string;
  total_rows: number;
  processed_rows: number;
  failed_rows: number;
  status: ImportStatus;
  progress_pct: number;
  started_at: string | null;
  completed_at: string | null;
  failure_message?: string | null;
}

export interface ImportErrorResponse {
  row_number: number;
  column_name: string | null;
  error_message: string;
}

/** Every API response is wrapped in Monica's `{ "data": ... }` envelope. */
export interface ApiEnvelope<T> {
  data: T;
}

/**
 * Progress is derived purely from the import record's own counters — never by
 * counting imported contacts, which the assignment explicitly forbids.
 */
export function calculateProgressPct(
  totalRows: number,
  processedRows: number,
): number {
  if (totalRows <= 0) {
    return 0;
  }

  return Math.min(100, Math.floor((processedRows / totalRows) * 100));
}
