import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Mirrors Monica's `App\Models\ContactFeedItem`.
 *
 * Monica's `CreateContact` service writes one of these on every contact
 * creation. It is reproduced here for a specific reason: it is the concrete
 * evidence that a bulk import must not insert contacts directly. A raw
 * `INSERT INTO contacts` would produce contacts that never appear in the
 * activity feed — see ENVOBYTE-ANALYSIS.md section 3.3.
 */
@Entity('contact_feed_items')
export class ContactFeedItem {
  static readonly ACTION_CONTACT_CREATED = 'contact_created';

  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'char', length: 36 })
  @Index('contact_feed_items_contact_id_index')
  contactId: string;

  @Column({ type: 'char', length: 36 })
  authorId: string;

  @Column({ type: 'varchar', length: 100 })
  action: string;

  @CreateDateColumn({ type: 'datetime', precision: 6 })
  createdAt: Date;
}
