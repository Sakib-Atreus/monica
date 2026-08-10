export const IMPORT_QUEUE = 'contact-imports';
export const IMPORT_JOB_NAME = 'process-contact-import';

/**
 * BullMQ retries the job on timeout or unexpected failure. Three attempts with
 * exponential backoff is enough to ride out a transient database blip without
 * hammering a genuinely broken import.
 */
export const IMPORT_JOB_ATTEMPTS = 3;
export const IMPORT_JOB_BACKOFF_MS = 5_000;

export interface ImportJobPayload {
  /**
   * Only the id travels on the queue. The worker re-reads the row, so it always
   * sees current state and there is no stale-payload class of bug — the same
   * reason Monica passes `withoutRelations()` models to its jobs.
   */
  importJobId: number;
}

/** Deterministic job id: a duplicate dispatch for the same import is a no-op. */
export function importJobKey(importJobId: number): string {
  return `import-${importJobId}`;
}
