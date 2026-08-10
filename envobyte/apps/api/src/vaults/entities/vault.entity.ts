import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { Account } from '../../accounts/entities/account.entity';
import { Contact } from '../../contacts/entities/contact.entity';

/**
 * Mirrors Monica's `App\Models\Vault`.
 *
 * Kept deliberately, even though the assignment only names `account_id`:
 * in Monica a contact belongs to a *vault*, not directly to an account
 * (ENVOBYTE-ANALYSIS.md section 3.4). Dropping the vault would mean the import
 * could not call a faithful contact-creation flow.
 */
@Entity('vaults')
export class Vault {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'char', length: 36 })
  @Index('vaults_account_id_index')
  accountId: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @CreateDateColumn({ type: 'datetime', precision: 6 })
  createdAt: Date;

  @UpdateDateColumn({ type: 'datetime', precision: 6 })
  updatedAt: Date;

  @ManyToOne(() => Account, (account) => account.vaults, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'account_id' })
  account: Account;

  @OneToMany(() => Contact, (contact) => contact.vault)
  contacts: Contact[];
}
