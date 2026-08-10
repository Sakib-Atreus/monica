import { createReadStream } from 'node:fs';
import { parse } from 'csv-parse';

export type RawCsvRow = Record<string, string>;

export interface NumberedRow {
  /** 1-based index over data rows; the header is not row 1. */
  rowNumber: number;
  raw: RawCsvRow;
}

const PARSER_OPTIONS = {
  columns: (header: string[]) =>
    header.map((column) => column.trim().toLowerCase().replace(/\s+/g, '_')),
  bom: true,
  trim: true,
  skip_empty_lines: true,
  // A short or long row is a row-level problem, not a reason to abort the file.
  // It surfaces as a validation failure for that row instead of killing the run.
  relax_column_count: true,
  relax_quotes: true,
} as const;

/**
 * Streams data rows one at a time.
 *
 * `for await` over the parser applies backpressure automatically: while the
 * caller is awaiting a chunk transaction, the parser stops pulling from the
 * file. Memory stays flat regardless of file size — a 500k-row CSV uses the
 * same RSS as a 50-row one.
 */
export async function* streamCsvRows(
  filePath: string,
): AsyncGenerator<NumberedRow> {
  const parser = createReadStream(filePath).pipe(parse(PARSER_OPTIONS));

  let rowNumber = 0;

  for await (const record of parser) {
    rowNumber += 1;
    yield { rowNumber, raw: record as RawCsvRow };
  }
}

/**
 * Counts data rows in a streaming pass, so `total_rows` is known before
 * processing starts and `progress_pct` is meaningful from the first chunk.
 *
 * Trade-off, stated plainly: this reads the file twice. The alternative —
 * leaving `total_rows` at 0 until the run finishes — makes progress
 * unreportable for the entire duration, which is the one thing the endpoint
 * exists to provide. The pass is sequential, parser-based (so quoted newlines
 * are counted correctly, unlike a naive newline count) and holds one row in
 * memory at a time.
 */
export async function countCsvDataRows(filePath: string): Promise<number> {
  const parser = createReadStream(filePath).pipe(parse(PARSER_OPTIONS));

  let count = 0;

  for await (const _record of parser) {
    count += 1;
  }

  return count;
}
