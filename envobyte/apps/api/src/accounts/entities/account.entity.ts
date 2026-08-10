import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';
import { Vault } from '../../vaults/entities/vault.entity';

/**
 * Top-level tenant, mirroring Monica's `App\Models\Account`.
 *
 * Monica uses UUID primary keys throughout (`HasUuids`), so the same choice is
 * kept here — see ENVOBYTE-ANALYSIS.md section 7.
 */
@Entity('accounts')
export class Account {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @CreateDateColumn({ type: 'datetime', precision: 6 })
  createdAt: Date;

  @UpdateDateColumn({ type: 'datetime', precision: 6 })
  updatedAt: Date;

  @OneToMany(() => User, (user) => user.account)
  users: User[];

  @OneToMany(() => Vault, (vault) => vault.account)
  vaults: Vault[];
}
