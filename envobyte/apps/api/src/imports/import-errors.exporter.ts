import { Injectable, Logger } from '@nestjs/common';
import { SUPPORTED_CSV_COLUMNS } from '@envobyte/shared';
import { stringify } from 'csv-stringify';
import { Readable } from 'node:stream';

import { ImportError } from './entities/import-error.entity';
import { ImportsService } from './imports.service';

/** Fixed leading columns, followed by the original row's own columns. */
const EXPORT_COLUMNS = [
  'row_number',
  'column_name',
  'error_message',
  ...SUPPORTED_CSV_COLUMNS,
];

/**
 * Turns an import's rejected rows back into a CSV the user can fix and
 * re-upload.
 *
 * Lives in its own service rather than in the controller: the controller's job
 * is to authorize the request and set headers, not to drive a stream. It also
 * makes the export independently testable.
 */
@Injectable()
export class ImportErrorsExporter {
  private readonly logger = new Logger(ImportErrorsExporter.name);

  constructor(private readonly imports: ImportsService) {}

  /**
   * Returns a readable stream, populated in the background.
   *
   * Rows are pushed in batches while the HTTP response consumes them, so an
   * import that rejected 100k rows exports without ever holding them all in
   * memory. Backpressure is the stream's responsibility, not ours.
   */
  stream(importJobId: number): Readable {
    const stringifier = stringify({ header: true, columns: EXPORT_COLUMNS });

    void this.pump(importJobId, stringifier);

    return stringifier;
  }

  private async pump(
    importJobId: number,
    stringifier: ReturnType<typeof stringify>,
  ): Promise<void> {
    try {
      for await (const batch of this.imports.iterateErrors(importJobId)) {
        for (const error of batch) {
          stringifier.write(this.toRow(error));
        }
      }

      stringifier.end();
    } catch (error) {
      this.logger.error(
        `Failed to export errors for import ${importJobId}: ${
          error instanceof Error ? error.message : error
        }`,
      );

      // Destroying the stream surfaces the failure to the HTTP client as a
      // truncated response rather than a silently short file.
      stringifier.destroy(
        error instanceof Error ? error : new Error('Export failed'),
      );
    }
  }

  private toRow(error: ImportError): Record<string, unknown> {
    const raw = (error.rawRow ?? {}) as Record<string, unknown>;

    return {
      row_number: error.rowNumber,
      column_name: error.columnName ?? '',
      error_message: error.errorMessage,
      ...Object.fromEntries(
        SUPPORTED_CSV_COLUMNS.map((column) => [column, raw[column] ?? '']),
      ),
    };
  }
}
