import { IsBooleanString, IsOptional, IsUUID } from 'class-validator';

/**
 * Multipart fields that accompany the upload. Values arrive as strings, hence
 * `IsBooleanString` rather than `IsBoolean`.
 */
export class CreateImportDto {
  /** Optional: which vault to import into. Defaults to the account's first. */
  @IsOptional()
  @IsUUID()
  vault_id?: string;

  /** Optional: bypass duplicate-file detection. */
  @IsOptional()
  @IsBooleanString()
  force?: string;
}
