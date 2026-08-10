import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

import { Vault } from '../../vaults/entities/vault.entity';

/**
 * Mirrors Monica's `App\Models\Contact` (the subset this assignment touches).
 *
 * Simplification worth flagging: Monica stores emails and phone numbers in a
 * separate `contact_information` table keyed by type. They are denormalised
 * onto the contact here because the CSV format is flat and modelling the full
 * contact-information hierarchy would add surface area without exercising any
 * part of the import problem. Documented in the README.
 */
@Entity('contacts')
@Unique('contacts_import_row_unique', ['importJobId', 'importRowNumber'])
export class Contact {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'char', length: 36 })
  @Index('contacts_vault_id_index')
  vaultId: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  firstName: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  lastName: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  middleName: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  nickname: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  email: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  phone: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  jobPosition: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  gender: string | null;

  @Column({ type: 'date', nullable: true })
  birthdate: string | null;

  @Column({ type: 'boolean', default: true })
  listed: boolean;

  @Column({ type: 'datetime', precision: 6, nullable: true })
  lastUpdatedAt: Date | null;

  /**
   * Idempotency key for background imports.
   *
   * Together with `import_row_number` this carries a UNIQUE constraint, so a
   * retried job physically cannot insert the same CSV row twice — the database
   * rejects it even if every layer above has a bug. Null for contacts created
   * through the normal UI/API path.
   */
  @Column({ type: 'int', unsigned: true, nullable: true })
  importJobId: number | null;

  @Column({ type: 'int', unsigned: true, nullable: true })
  importRowNumber: number | null;

  @CreateDateColumn({ type: 'datetime', precision: 6 })
  createdAt: Date;

  @UpdateDateColumn({ type: 'datetime', precision: 6 })
  updatedAt: Date;

  @ManyToOne(() => Vault, (vault) => vault.contacts, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'vault_id' })
  vault: Vault;
}
