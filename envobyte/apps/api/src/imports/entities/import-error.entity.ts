import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { ImportJob } from './import-job.entity';

/**
 * One row per rejected CSV row (or per rejected column within a row).
 *
 * Why a table rather than a JSON column on `import_jobs`:
 *   - a 100k-row file with a bad header would produce a JSON blob large enough
 *     to be a problem to write, read and replicate;
 *   - the "download rejected rows" feature needs to stream results, which
 *     means an indexed table, not a parsed blob;
 *   - an error UI wants pagination and filtering by column.
 *
 * Cost is one batched insert per chunk, which is negligible next to the
 * contact inserts happening in the same transaction.
 */
@Entity('import_errors')
export class ImportError {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ type: 'int', unsigned: true })
  @Index('import_errors_import_job_id_index')
  importJobId: number;

  /** 1-based, counting data rows only — the header is not row 1. */
  @Column({ type: 'int', unsigned: true })
  rowNumber: number;

  /** Null when the failure is not attributable to a single column. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  columnName: string | null;

  @Column({ type: 'text' })
  errorMessage: string;

  /**
   * The original row, kept verbatim so the rejected-rows CSV can be
   * regenerated without re-reading the upload (which may have been cleaned up).
   */
  @Column({ type: 'json', nullable: true })
  rawRow: Record<string, unknown> | null;

  @CreateDateColumn({ type: 'datetime', precision: 6 })
  createdAt: Date;

  @ManyToOne(() => ImportJob, (job) => job.errors, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'import_job_id' })
  importJob: ImportJob;
}
