import { CsvRow } from '@envobyte/shared';

import { CreateContactDto } from '../contacts/dto/create-contact.dto';

/**
 * Maps a validated CSV row onto the same DTO the HTTP endpoint uses, so both
 * paths converge on one contact-creation flow.
 */
export function mapRowToCreateContactDto(
  vaultId: string,
  row: CsvRow,
): CreateContactDto {
  return {
    vault_id: vaultId,
    first_name: row.first_name,
    last_name: row.last_name,
    middle_name: row.middle_name,
    nickname: row.nickname,
    email: row.email,
    phone: row.phone,
    job_position: row.job_position,
    gender: row.gender,
    birthdate: row.birthdate,
    listed: true,
  };
}
