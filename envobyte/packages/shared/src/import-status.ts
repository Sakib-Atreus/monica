/**
 * Lifecycle of an import, mirroring the four states named in the assignment.
 *
 * pending    -> record created, job queued, worker has not picked it up
 * processing -> worker has claimed it and is streaming rows
 * completed  -> every row was attempted; some may have been rejected
 * failed     -> a system-level error stopped the run, or zero rows succeeded
 */
export const IMPORT_STATUS = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  FAILED: 'failed',
} as const;

export type ImportStatus = (typeof IMPORT_STATUS)[keyof typeof IMPORT_STATUS];

export const TERMINAL_IMPORT_STATUSES: readonly ImportStatus[] = [
  IMPORT_STATUS.COMPLETED,
  IMPORT_STATUS.FAILED,
];

export function isTerminalStatus(status: ImportStatus): boolean {
  return TERMINAL_IMPORT_STATUSES.includes(status);
}
