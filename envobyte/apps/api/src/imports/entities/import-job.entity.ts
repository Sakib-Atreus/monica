import { IMPORT_STATUS, ImportStatus } from '@envobyte/shared';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { ImportError } from './import-error.entity';

/**
 * The import record. Everything the progress endpoint reports is read from
 * here — the assignment forbids deriving progress by counting contacts, and
 * counting them would also be wrong the moment a contact is deleted.
 */
@Entity('import_jobs')
@Index('import_jobs_account_status_index', ['accountId', 'status'])
export class ImportJob {
  /**
   * Auto-increment integer rather than a UUID, unlike the rest of the schema.
   * The assignment's example responses show `"id": 1` and a numeric id keeps
   * `GET /api/import/:id` readable. The foreign keys below stay UUIDs to match
   * Monica's models.
   */
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id: number;

  @Column({ type: 'char', length: 36 })
  accountId: string;

  @Column({ type: 'char', length: 36 })
  userId: string;

  /**
   * Which vault the imported contacts land in. Not in the assignment's column
   * list, but required because Monica scopes contacts by vault rather than by
   * account (ENVOBYTE-ANALYSIS.md section 7).
   */
  @Column({ type: 'char', length: 36 })
  vaultId: string;

  /** Original name of the uploaded file, as the user sees it. */
  @Column({ type: 'varchar', length: 255 })
  filename: string;

  /** Absolute path on disk. Never web-servable. */
  @Column({ type: 'varchar', length: 512 })
  filePath: string;

  /**
   * sha256 of the uploaded file. Two jobs:
   *   1. duplicate-upload detection (bonus feature),
   *   2. a retry integrity check — if the file on disk changed between
   *      attempts, row numbers would shift and the checkpoint below would be
   *      meaningless, so the job fails loudly instead.
   */
  @Column({ type: 'char', length: 64, nullable: true })
  @Index('import_jobs_file_hash_index')
  fileHash: string | null;

  @Column({ type: 'int', unsigned: true, default: 0 })
  totalRows: number;

  @Column({ type: 'int', unsigned: true, default: 0 })
  processedRows: number;

  @Column({ type: 'int', unsigned: true, default: 0 })
  failedRows: number;

  /**
   * Retry checkpoint: the highest row number whose outcome is durably
   * committed. Written inside the same transaction as that chunk's contacts
   * and counters, so on retry the worker resumes from exactly here and cannot
   * double-count or double-insert.
   */
  @Column({ type: 'int', unsigned: true, default: 0 })
  lastRowNumber: number;

  @Column({
    type: 'enum',
    enum: Object.values(IMPORT_STATUS),
    default: IMPORT_STATUS.PENDING,
  })
  status: ImportStatus;

  /** System-level failure detail. Row-level problems go to `import_errors`. */
  @Column({ type: 'text', nullable: true })
  failureMessage: string | null;

  @Column({ type: 'datetime', precision: 6, nullable: true })
  startedAt: Date | null;

  @Column({ type: 'datetime', precision: 6, nullable: true })
  completedAt: Date | null;

  @CreateDateColumn({ type: 'datetime', precision: 6 })
  createdAt: Date;

  @UpdateDateColumn({ type: 'datetime', precision: 6 })
  updatedAt: Date;

  @OneToMany(() => ImportError, (error) => error.importJob)
  errors: ImportError[];
}
