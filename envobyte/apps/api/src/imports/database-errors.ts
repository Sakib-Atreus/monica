/**
 * MySQL's duplicate-entry error number.
 *
 * Hit when a retried import tries to re-insert a CSV row that a previous
 * attempt already committed, via the UNIQUE index on
 * `contacts (import_job_id, import_row_number)`.
 */
const ER_DUP_ENTRY = 1062;

interface DriverErrorLike {
  errno?: number;
  code?: string;
}

export function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const driverError = (error as { driverError?: DriverErrorLike }).driverError;
  const candidate = driverError ?? (error as DriverErrorLike);

  return (
    candidate.errno === ER_DUP_ENTRY || candidate.code === 'ER_DUP_ENTRY'
  );
}
