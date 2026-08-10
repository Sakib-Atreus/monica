import { InjectQueue } from '@nestjs/bullmq';
import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IMPORT_STATUS } from '@envobyte/shared';
import { Queue } from 'bullmq';
import { Not, Repository } from 'typeorm';

import { User } from '../users/entities/user.entity';
import { Vault } from '../vaults/entities/vault.entity';
import {
  IMPORT_JOB_ATTEMPTS,
  IMPORT_JOB_BACKOFF_MS,
  IMPORT_JOB_NAME,
  IMPORT_QUEUE,
  ImportJobPayload,
  importJobKey,
} from './import.constants';
import { ImportError } from './entities/import-error.entity';
import { ImportJob } from './entities/import-job.entity';
import { ImportStorageService } from './storage/import-storage.service';

export interface CreateImportOptions {
  vaultId?: string;
  /** Bypasses duplicate-file detection. */
  force?: boolean;
}

@Injectable()
export class ImportsService {
  private readonly logger = new Logger(ImportsService.name);

  constructor(
    @InjectRepository(ImportJob)
    private readonly importJobs: Repository<ImportJob>,
    @InjectRepository(ImportError)
    private readonly importErrors: Repository<ImportError>,
    @InjectRepository(Vault)
    private readonly vaults: Repository<Vault>,
    @InjectQueue(IMPORT_QUEUE)
    private readonly queue: Queue<ImportJobPayload>,
    private readonly storage: ImportStorageService,
  ) {}

  /**
   * Records the upload and hands the work to the queue.
   *
   * Nothing here parses the CSV — the request returns in roughly the same time
   * for a 5-row file as for a 500k-row one, which is the entire point of the
   * exercise.
   */
  async createFromUpload(
    user: User,
    file: Express.Multer.File,
    options: CreateImportOptions = {},
  ): Promise<ImportJob> {
    const vault = await this.resolveVault(user, options.vaultId);
    const fileHash = await this.storage.hash(file.path);

    if (!options.force) {
      await this.assertNotDuplicate(user, fileHash, file.path);
    }

    const record = await this.importJobs.save(
      this.importJobs.create({
        accountId: user.accountId,
        userId: user.id,
        vaultId: vault.id,
        filename: file.originalname,
        filePath: file.path,
        fileHash,
        status: IMPORT_STATUS.PENDING,
        totalRows: 0,
        processedRows: 0,
        failedRows: 0,
        lastRowNumber: 0,
      }),
    );

    // Enqueued only after the row is committed: a worker that starts instantly
    // must be able to find the record it is told to process.
    try {
      await this.queue.add(
        IMPORT_JOB_NAME,
        { importJobId: record.id },
        {
          // Deterministic id — a duplicate dispatch for the same import (a
          // double-submitted form, a retried HTTP request) is a no-op rather
          // than a second worker racing the first.
          jobId: importJobKey(record.id),
          attempts: IMPORT_JOB_ATTEMPTS,
          backoff: { type: 'exponential', delay: IMPORT_JOB_BACKOFF_MS },
          removeOnComplete: { count: 100 },
          removeOnFail: false,
        },
      );
    } catch (error) {
      // An import that was never queued will never run. Say so immediately
      // rather than leaving a row stuck in `pending` forever.
      const message =
        error instanceof Error ? error.message : 'Could not queue import';

      await this.importJobs.update(record.id, {
        status: IMPORT_STATUS.FAILED,
        failureMessage: `Failed to queue import: ${message}`,
        completedAt: new Date(),
      });

      this.logger.error(`Could not enqueue import ${record.id}: ${message}`);
      throw new InternalServerErrorException('Could not queue the import');
    }

    return record;
  }

  /**
   * Account-scoped lookup.
   *
   * Returns 404 rather than 403 for an import belonging to another account —
   * a 403 would confirm that the id exists.
   */
  async findForUser(user: User, id: number): Promise<ImportJob> {
    const record = await this.importJobs.findOne({
      where: { id, accountId: user.accountId },
    });

    if (!record) {
      throw new NotFoundException(`Import ${id} not found`);
    }

    return record;
  }

  async listErrors(
    user: User,
    id: number,
    limit = 50,
    offset = 0,
  ): Promise<{ items: ImportError[]; total: number }> {
    await this.findForUser(user, id);

    const [items, total] = await this.importErrors.findAndCount({
      where: { importJobId: id },
      order: { rowNumber: 'ASC', id: 'ASC' },
      take: limit,
      skip: offset,
    });

    return { items, total };
  }

  /** Streams errors in batches so a huge rejection list never lands in memory. */
  async *iterateErrors(
    id: number,
    batchSize = 500,
  ): AsyncGenerator<ImportError[]> {
    let offset = 0;

    for (;;) {
      const batch = await this.importErrors.find({
        where: { importJobId: id },
        order: { rowNumber: 'ASC', id: 'ASC' },
        take: batchSize,
        skip: offset,
      });

      if (batch.length === 0) {
        return;
      }

      yield batch;
      offset += batch.length;
    }
  }

  private async resolveVault(user: User, vaultId?: string): Promise<Vault> {
    if (vaultId) {
      const vault = await this.vaults.findOne({
        where: { id: vaultId, accountId: user.accountId },
      });

      if (!vault) {
        throw new NotFoundException(`Vault ${vaultId} not found`);
      }

      return vault;
    }

    // No vault supplied: fall back to the account's first vault, the way
    // Monica falls back to a vault's default template when none is given.
    const fallback = await this.vaults.findOne({
      where: { accountId: user.accountId },
      order: { createdAt: 'ASC' },
    });

    if (!fallback) {
      throw new UnprocessableEntityException(
        'This account has no vault to import contacts into',
      );
    }

    return fallback;
  }

  /**
   * Duplicate-file detection (bonus feature).
   *
   * Matching on content hash rather than filename catches the common case —
   * a user clicking upload twice — without blocking a genuinely revised file
   * that happens to keep its name. Failed imports are excluded so that
   * re-uploading after fixing an infrastructure problem still works.
   */
  private async assertNotDuplicate(
    user: User,
    fileHash: string,
    uploadedPath: string,
  ): Promise<void> {
    const existing = await this.importJobs.findOne({
      where: {
        accountId: user.accountId,
        fileHash,
        status: Not(IMPORT_STATUS.FAILED),
      },
      order: { createdAt: 'DESC' },
    });

    if (!existing) {
      return;
    }

    // The upload is already on disk; drop it rather than leaving an orphan.
    await this.storage.remove(uploadedPath);

    throw new ConflictException({
      message:
        'This file has already been imported. Pass force=true to import it again.',
      existing_import_id: existing.id,
      existing_import_status: existing.status,
    });
  }
}
