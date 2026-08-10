import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import {
  collectRowErrors,
  csvRowSchema,
  IMPORT_STATUS,
  isTerminalStatus,
} from '@envobyte/shared';
import { Job } from 'bullmq';
import { DataSource, DeepPartial, EntityManager } from 'typeorm';

import { appConfig } from '../config/configuration';
import { ContactsService } from '../contacts/contacts.service';
import { User } from '../users/entities/user.entity';
import { countCsvDataRows, NumberedRow, streamCsvRows } from './csv/csv-reader';
import { isUniqueViolation } from './database-errors';
import { ImportError } from './entities/import-error.entity';
import { ImportJob } from './entities/import-job.entity';
import { IMPORT_QUEUE, ImportJobPayload } from './import.constants';
import { mapRowToCreateContactDto } from './import-row.mapper';
import { ImportStorageService } from './storage/import-storage.service';

interface ChunkOutcome {
  attempted: number;
  failed: number;
  skippedDuplicates: number;
}

/**
 * What happened to a single CSV row.
 *
 * `alreadyImported` is distinct from `imported` because it must not advance the
 * counters — the attempt that originally committed the row already did.
 */
type RowOutcome =
  | { kind: 'imported' }
  | { kind: 'alreadyImported' }
  | { kind: 'rejected'; errors: Array<DeepPartial<ImportError>> };

/**
 * Processes one uploaded CSV per job, streaming it in chunks.
 *
 * Deliberately one job for the whole file rather than Monica's one-job-per-record
 * fan-out (ENVOBYTE-ANALYSIS.md 3.2): the assignment permits it, and it keeps
 * `processed_rows` a single-writer counter instead of a race between workers.
 */
@Processor(IMPORT_QUEUE, { concurrency: 1 })
export class ImportProcessor extends WorkerHost {
  private readonly logger = new Logger(ImportProcessor.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly contacts: ContactsService,
    private readonly storage: ImportStorageService,
  ) {
    super();
  }

  async process(job: Job<ImportJobPayload>): Promise<void> {
    const { importJobId } = job.data;
    const repository = this.dataSource.getRepository(ImportJob);

    const record = await repository.findOne({ where: { id: importJobId } });

    if (!record) {
      // The import was deleted while queued. Nothing to do, and nothing worth
      // retrying — returning cleanly stops BullMQ re-running it forever.
      this.logger.warn(`Import ${importJobId} no longer exists; skipping`);
      return;
    }

    if (isTerminalStatus(record.status)) {
      // A retry that arrives after the run already finished. Returning without
      // work is what makes the job safe to deliver more than once.
      this.logger.log(
        `Import ${importJobId} is already ${record.status}; nothing to do`,
      );
      return;
    }

    try {
      await this.run(record);
    } catch (error) {
      await this.handleSystemFailure(job, importJobId, error);
      // Rethrow so BullMQ records the failure and schedules the retry.
      throw error;
    }
  }

  private async run(record: ImportJob): Promise<void> {
    const repository = this.dataSource.getRepository(ImportJob);

    await this.assertFileIntegrity(record);

    // pending -> processing. `started_at` is only stamped once, so a retry
    // reports when the work actually began rather than when it resumed.
    await repository.update(record.id, {
      status: IMPORT_STATUS.PROCESSING,
      startedAt: record.startedAt ?? new Date(),
      failureMessage: null,
    });

    const totalRows = await this.ensureTotalRows(record);
    const author = await this.loadAuthor(record);
    const chunkSize = appConfig().imports.chunkSize;

    this.logger.log(
      `Import ${record.id}: ${totalRows} rows, resuming after row ${record.lastRowNumber}`,
    );

    let buffer: NumberedRow[] = [];

    for await (const row of streamCsvRows(record.filePath)) {
      // Checkpoint resume: everything up to `last_row_number` is durably
      // committed, so skip it rather than re-creating contacts and
      // double-counting progress.
      if (row.rowNumber <= record.lastRowNumber) {
        continue;
      }

      buffer.push(row);

      if (buffer.length >= chunkSize) {
        await this.flushChunk(record, author, buffer);
        buffer = [];
      }
    }

    if (buffer.length > 0) {
      await this.flushChunk(record, author, buffer);
    }

    await this.finalize(record.id);
  }

  /**
   * Processes one chunk inside a single transaction.
   *
   * This is where retry safety actually lives. Contacts, their feed items, the
   * row-level errors, the counters and the row checkpoint all commit together
   * or not at all — so the failure mode the assignment asks about ("crashes
   * after creating a contact but before updating the progress counter") cannot
   * occur. The largest amount of work a crash can cost is one uncommitted
   * chunk, which the retry redoes from the checkpoint.
   */
  private async flushChunk(
    record: ImportJob,
    author: User,
    chunk: NumberedRow[],
  ): Promise<ChunkOutcome> {
    return this.dataSource.transaction(async (manager) => {
      const errors: Array<DeepPartial<ImportError>> = [];
      let failed = 0;
      let skippedDuplicates = 0;

      for (const row of chunk) {
        const outcome = await this.importRow(manager, record, author, row);

        if (outcome.kind === 'rejected') {
          errors.push(...outcome.errors);
          failed += 1;
        } else if (outcome.kind === 'alreadyImported') {
          skippedDuplicates += 1;
        }
      }

      if (errors.length > 0) {
        // One batched write per chunk rather than one per bad row.
        await manager.save(ImportError, errors);
      }

      const attempted = chunk.length - skippedDuplicates;

      await this.commitProgress(manager, record.id, {
        attempted,
        failed,
        lastRowNumber: chunk[chunk.length - 1].rowNumber,
      });

      return { attempted, failed, skippedDuplicates };
    });
  }

  /**
   * Attempts a single row and reports what happened, without throwing.
   *
   * Returning an outcome rather than throwing is Monica's own model —
   * `ImportVCard::process()` returns `['error' => ...]` so that one unusable
   * record cannot abort the run (ENVOBYTE-ANALYSIS.md §4.1).
   *
   * Note this runs *inside* the chunk transaction and deliberately swallows
   * database errors. That is safe because InnoDB rolls back the failing
   * statement, not the whole transaction, so rows after a bad one still commit.
   */
  private async importRow(
    manager: EntityManager,
    record: ImportJob,
    author: User,
    { rowNumber, raw }: NumberedRow,
  ): Promise<RowOutcome> {
    const parsed = csvRowSchema.safeParse(raw);

    if (!parsed.success) {
      return {
        kind: 'rejected',
        errors: collectRowErrors(parsed.error).map((issue) => ({
          importJobId: record.id,
          rowNumber,
          columnName: issue.column,
          errorMessage: issue.message,
          rawRow: raw,
        })),
      };
    }

    try {
      await this.contacts.create(
        author,
        mapRowToCreateContactDto(record.vaultId, parsed.data),
        { manager, importOrigin: { importJobId: record.id, rowNumber } },
      );

      return { kind: 'imported' };
    } catch (error) {
      // The UNIQUE index on (import_job_id, import_row_number) rejected this
      // row because an earlier attempt already committed it. Its counters were
      // incremented in that same transaction, so it must not be counted again.
      if (isUniqueViolation(error)) {
        return { kind: 'alreadyImported' };
      }

      return {
        kind: 'rejected',
        errors: [
          {
            importJobId: record.id,
            rowNumber,
            columnName: null,
            errorMessage:
              error instanceof Error
                ? error.message
                : 'Unknown error while creating the contact',
            rawRow: raw,
          },
        ],
      };
    }
  }

  /**
   * Atomic SQL increments (`SET processed_rows = processed_rows + n`) rather
   * than read-modify-write, so the counters stay correct even if a second
   * writer ever touches the same row.
   */
  private async commitProgress(
    manager: EntityManager,
    importJobId: number,
    progress: { attempted: number; failed: number; lastRowNumber: number },
  ): Promise<void> {
    if (progress.attempted > 0) {
      await manager.increment(
        ImportJob,
        { id: importJobId },
        'processedRows',
        progress.attempted,
      );
    }

    if (progress.failed > 0) {
      await manager.increment(
        ImportJob,
        { id: importJobId },
        'failedRows',
        progress.failed,
      );
    }

    await manager.update(
      ImportJob,
      { id: importJobId },
      { lastRowNumber: progress.lastRowNumber },
    );
  }

  /**
   * Terminal state, derived from the record rather than from in-memory
   * counters — which matters because a retry's memory starts empty but the
   * record already holds the previous attempt's committed progress.
   */
  private async finalize(importJobId: number): Promise<void> {
    const repository = this.dataSource.getRepository(ImportJob);
    const fresh = await repository.findOneOrFail({ where: { id: importJobId } });

    const succeeded = fresh.processedRows - fresh.failedRows;
    const nothingImported = succeeded <= 0;

    let failureMessage: string | null = null;

    if (nothingImported) {
      failureMessage =
        fresh.totalRows === 0
          ? 'The uploaded file contained no data rows.'
          : `All ${fresh.totalRows} rows were rejected; no contacts were imported.`;
    }

    await repository.update(importJobId, {
      // Rejected rows alone never fail the import — only a run where *nothing*
      // was imported does, exactly as the assignment specifies.
      status: nothingImported ? IMPORT_STATUS.FAILED : IMPORT_STATUS.COMPLETED,
      completedAt: new Date(),
      failureMessage,
    });

    this.logger.log(
      `Import ${importJobId} finished: ${fresh.processedRows} processed, ${fresh.failedRows} failed`,
    );
  }

  /**
   * A system-level error, as opposed to a bad row.
   *
   * Only the final attempt writes `failed`. Earlier attempts deliberately leave
   * the record in `processing` so the retry can resume from the checkpoint —
   * marking it failed immediately would make a transient database blip look
   * permanent.
   */
  private async handleSystemFailure(
    job: Job<ImportJobPayload>,
    importJobId: number,
    error: unknown,
  ): Promise<void> {
    const message =
      error instanceof Error ? error.message : 'Unknown system failure';
    const maxAttempts = job.opts?.attempts ?? 1;
    const isFinalAttempt = job.attemptsMade + 1 >= maxAttempts;

    if (!isFinalAttempt) {
      this.logger.warn(
        `Import ${importJobId} failed on attempt ${job.attemptsMade + 1}/${maxAttempts}, will retry: ${message}`,
      );
      return;
    }

    this.logger.error(`Import ${importJobId} failed permanently: ${message}`);

    await this.dataSource.getRepository(ImportJob).update(importJobId, {
      status: IMPORT_STATUS.FAILED,
      failureMessage: message,
      completedAt: new Date(),
    });
  }

  /**
   * Guards the checkpoint's core assumption: that row N means the same thing
   * on this attempt as it did on the last one. If the file changed underneath
   * us, resuming would silently import the wrong rows, so fail loudly instead.
   */
  private async assertFileIntegrity(record: ImportJob): Promise<void> {
    if (!(await this.storage.exists(record.filePath))) {
      throw new Error(`Uploaded file is missing at ${record.filePath}`);
    }

    if (!record.fileHash) {
      return;
    }

    const currentHash = await this.storage.hash(record.filePath);

    if (currentHash !== record.fileHash) {
      throw new Error(
        'The uploaded file changed on disk after it was queued; row checkpoints are no longer valid',
      );
    }
  }

  private async ensureTotalRows(record: ImportJob): Promise<number> {
    if (record.totalRows > 0) {
      return record.totalRows;
    }

    const totalRows = await countCsvDataRows(record.filePath);

    await this.dataSource
      .getRepository(ImportJob)
      .update(record.id, { totalRows });

    record.totalRows = totalRows;
    return totalRows;
  }

  private async loadAuthor(record: ImportJob): Promise<User> {
    const author = await this.dataSource
      .getRepository(User)
      .findOne({ where: { id: record.userId } });

    if (!author) {
      throw new Error(
        `User ${record.userId} who started import ${record.id} no longer exists`,
      );
    }

    return author;
  }
}
