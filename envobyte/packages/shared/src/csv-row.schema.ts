import { z } from 'zod';

/**
 * Validation for a single CSV data row.
 *
 * This deliberately mirrors Monica's `CreateContact` service rules
 * (app/Domains/Contact/ManageContact/Services/CreateContact.php): every name
 * part is optional and capped at 255 characters. Monica itself allows a contact
 * with no name at all, but a nameless row in a bulk import is almost always a
 * malformed line rather than an intentional record, so the assignment's
 * "missing required name" rule is enforced here as a cross-field check.
 *
 * Errors are returned, never thrown — the same error-as-value model
 * `ImportVCard::process()` already uses in Monica.
 */

const optionalTrimmedString = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `must be ${max} characters or fewer`)
    .optional()
    .transform((value) => (value === '' ? undefined : value));

export const GENDER_VALUES = ['male', 'female', 'other'] as const;

export const csvRowSchema = z
  .object({
    first_name: optionalTrimmedString(255),
    last_name: optionalTrimmedString(255),
    middle_name: optionalTrimmedString(255),
    nickname: optionalTrimmedString(255),
    email: z
      .string()
      .trim()
      .email('is not a valid email address')
      .max(255, 'must be 255 characters or fewer')
      .optional()
      .or(z.literal('').transform(() => undefined)),
    phone: optionalTrimmedString(50),
    job_position: optionalTrimmedString(255),
    gender: z
      .enum(GENDER_VALUES, {
        errorMap: () => ({
          message: `must be one of: ${GENDER_VALUES.join(', ')}`,
        }),
      })
      .optional()
      .or(z.literal('').transform(() => undefined)),
    // Deliberately a single check rather than `.regex(...).refine(...)`:
    // chaining two checks makes one bad date produce two `import_errors` rows,
    // which reads as two separate problems in the rejected-rows export.
    birthdate: z
      .string()
      .trim()
      .refine(
        (value) =>
          /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)),
        'must be a date in YYYY-MM-DD format',
      )
      .optional()
      .or(z.literal('').transform(() => undefined)),
  })
  .superRefine((row, ctx) => {
    const hasName = Boolean(row.first_name || row.last_name || row.nickname);

    if (!hasName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['first_name'],
        message:
          'a contact needs at least one of first_name, last_name or nickname',
      });
    }
  });

export type CsvRow = z.infer<typeof csvRowSchema>;

/** Columns the importer understands. Unknown columns are ignored, not rejected. */
export const SUPPORTED_CSV_COLUMNS = [
  'first_name',
  'last_name',
  'middle_name',
  'nickname',
  'email',
  'phone',
  'job_position',
  'gender',
  'birthdate',
] as const;

export interface RowValidationError {
  column: string | null;
  message: string;
}

/**
 * Flattens a zod failure into one error per offending column, so each becomes a
 * row in `import_errors` with a usable column name.
 */
export function collectRowErrors(error: z.ZodError): RowValidationError[] {
  return error.issues.map((issue) => ({
    column: issue.path.length > 0 ? String(issue.path[0]) : null,
    message:
      issue.path.length > 0
        ? `${String(issue.path[0])} ${issue.message}`
        : issue.message,
  }));
}
