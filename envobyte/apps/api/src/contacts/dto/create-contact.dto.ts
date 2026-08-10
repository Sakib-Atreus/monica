import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

import { GENDER_VALUES } from '@envobyte/shared';

/**
 * Mirrors the rules block of Monica's `CreateContact` service: every name part
 * optional, capped at 255. The import maps a validated CSV row onto this same
 * DTO, so HTTP callers and the queue go through identical validation.
 */
export class CreateContactDto {
  @IsUUID()
  vault_id: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  first_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  last_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  middle_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  nickname?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  job_position?: string;

  @IsOptional()
  @IsIn(GENDER_VALUES)
  gender?: string;

  @IsOptional()
  @IsDateString()
  birthdate?: string;

  @IsOptional()
  @IsBoolean()
  listed?: boolean;
}
