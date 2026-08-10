import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, DeepPartial, EntityManager } from 'typeorm';

import { User } from '../users/entities/user.entity';
import { Vault } from '../vaults/entities/vault.entity';
import { CreateContactDto } from './dto/create-contact.dto';
import { ContactFeedItem } from './entities/contact-feed-item.entity';
import { Contact } from './entities/contact.entity';

/**
 * Where a contact came from, when it was created by a background import.
 * Persisted as the `(import_job_id, import_row_number)` idempotency key.
 */
export interface ContactImportOrigin {
  importJobId: number;
  rowNumber: number;
}

/**
 * Snake_case DTO to camelCase entity. Kept out of the service so `create()`
 * reads as the four steps it performs — authorize, insert, stamp, feed item —
 * rather than as a wall of field mapping.
 */
// Each `??` counts as a branch, so the complexity rule scores this at 15. A
// flat field-for-field mapping is not complex in any way that matters to a
// reader, and splitting it up would only hide the mapping.
// eslint-disable-next-line complexity
function toContactAttributes(
  dto: CreateContactDto,
  importOrigin?: ContactImportOrigin,
): DeepPartial<Contact> {
  return {
    vaultId: dto.vault_id,
    firstName: dto.first_name ?? null,
    lastName: dto.last_name ?? null,
    middleName: dto.middle_name ?? null,
    nickname: dto.nickname ?? null,
    email: dto.email ?? null,
    phone: dto.phone ?? null,
    jobPosition: dto.job_position ?? null,
    gender: dto.gender ?? null,
    birthdate: dto.birthdate ?? null,
    listed: dto.listed ?? true,
    lastUpdatedAt: new Date(),
    importJobId: importOrigin?.importJobId ?? null,
    importRowNumber: importOrigin?.rowNumber ?? null,
  };
}

export interface CreateContactOptions {
  /**
   * Enlists the write in a caller-supplied transaction.
   *
   * This is the single most important design decision in the whole feature.
   * The import processor opens one transaction per 50-row chunk and passes its
   * manager here, so contact creation, the feed item, and the progress counters
   * all commit together. Without it, a crash between "contact created" and
   * "counter incremented" would leave the two permanently out of step.
   *
   * Note that Monica's own `CreateContact` is *not* transactional — it performs
   * three writes with no atomicity guarantee (ENVOBYTE-ANALYSIS.md 3.3). Making
   * the boundary injectable is the deliberate improvement.
   */
  manager?: EntityManager;
  importOrigin?: ContactImportOrigin;
}

@Injectable()
export class ContactsService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * The canonical contact-creation flow. Everything that creates a contact —
   * the HTTP endpoint and the import job alike — goes through here.
   *
   * Reproduces Monica's `CreateContact::execute()` step for step:
   * authorize, insert, stamp `last_updated_at`, write a feed item.
   */
  async create(
    author: User,
    dto: CreateContactDto,
    options: CreateContactOptions = {},
  ): Promise<Contact> {
    const manager = options.manager ?? this.dataSource.manager;

    await this.assertVaultBelongsToAuthorAccount(manager, author, dto.vault_id);

    const contact = manager.create(
      Contact,
      toContactAttributes(dto, options.importOrigin),
    );

    const saved = await manager.save(Contact, contact);

    // Monica writes this on every contact creation. Skipping it would leave
    // imported contacts invisible in the activity feed — the concrete reason
    // the import must not insert rows directly.
    await manager.insert(ContactFeedItem, {
      contactId: saved.id,
      authorId: author.id,
      action: ContactFeedItem.ACTION_CONTACT_CREATED,
    });

    return saved;
  }

  async listForAccount(
    author: User,
    limit = 50,
    offset = 0,
  ): Promise<{ items: Contact[]; total: number }> {
    const [items, total] = await this.dataSource
      .getRepository(Contact)
      .createQueryBuilder('contact')
      .innerJoin(Vault, 'vault', 'vault.id = contact.vault_id')
      .where('vault.account_id = :accountId', { accountId: author.accountId })
      .orderBy('contact.created_at', 'DESC')
      .take(limit)
      .skip(offset)
      .getManyAndCount();

    return { items, total };
  }

  /**
   * Authorization lives in the service, not the controller — Monica's
   * convention (`BaseService::validateRules`). It means a queued job cannot
   * bypass account scoping just because no HTTP guard ran.
   */
  private async assertVaultBelongsToAuthorAccount(
    manager: EntityManager,
    author: User,
    vaultId: string,
  ): Promise<void> {
    const vault = await manager.findOne(Vault, { where: { id: vaultId } });

    if (!vault) {
      throw new NotFoundException(`Vault ${vaultId} does not exist`);
    }

    if (vault.accountId !== author.accountId) {
      throw new ForbiddenException(
        'You do not have permission to write to this vault',
      );
    }
  }
}
