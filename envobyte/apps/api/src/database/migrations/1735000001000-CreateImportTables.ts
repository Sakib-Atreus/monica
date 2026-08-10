import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The background import system's schema.
 *
 * Note on `row_number`: ROW_NUMBER is a reserved word in MySQL 8 (it is a
 * window function), so the column must be back-quoted everywhere it appears in
 * raw SQL. The name is kept because it is the assignment's own terminology and
 * TypeORM quotes identifiers automatically in generated queries.
 */
export class CreateImportTables1735000001000 implements MigrationInterface {
  name = 'CreateImportTables1735000001000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE \`import_jobs\` (
        \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`account_id\` CHAR(36) NOT NULL,
        \`user_id\` CHAR(36) NOT NULL,
        \`vault_id\` CHAR(36) NOT NULL,
        \`filename\` VARCHAR(255) NOT NULL,
        \`file_path\` VARCHAR(512) NOT NULL,
        \`file_hash\` CHAR(64) NULL,
        \`total_rows\` INT UNSIGNED NOT NULL DEFAULT 0,
        \`processed_rows\` INT UNSIGNED NOT NULL DEFAULT 0,
        \`failed_rows\` INT UNSIGNED NOT NULL DEFAULT 0,
        \`last_row_number\` INT UNSIGNED NOT NULL DEFAULT 0,
        \`status\` ENUM('pending','processing','completed','failed') NOT NULL DEFAULT 'pending',
        \`failure_message\` TEXT NULL,
        \`started_at\` DATETIME(6) NULL,
        \`completed_at\` DATETIME(6) NULL,
        \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updated_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        -- Serves the "list my imports" and "find stuck imports" queries.
        KEY \`import_jobs_account_status_index\` (\`account_id\`, \`status\`),
        -- Serves duplicate-upload detection.
        KEY \`import_jobs_file_hash_index\` (\`file_hash\`),
        CONSTRAINT \`import_jobs_account_id_foreign\`
          FOREIGN KEY (\`account_id\`) REFERENCES \`accounts\` (\`id\`) ON DELETE CASCADE,
        CONSTRAINT \`import_jobs_user_id_foreign\`
          FOREIGN KEY (\`user_id\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE,
        CONSTRAINT \`import_jobs_vault_id_foreign\`
          FOREIGN KEY (\`vault_id\`) REFERENCES \`vaults\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await queryRunner.query(`
      CREATE TABLE \`import_errors\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`import_job_id\` INT UNSIGNED NOT NULL,
        \`row_number\` INT UNSIGNED NOT NULL,
        \`column_name\` VARCHAR(100) NULL,
        \`error_message\` TEXT NOT NULL,
        \`raw_row\` JSON NULL,
        \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        KEY \`import_errors_import_job_id_index\` (\`import_job_id\`, \`row_number\`),
        CONSTRAINT \`import_errors_import_job_id_foreign\`
          FOREIGN KEY (\`import_job_id\`) REFERENCES \`import_jobs\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Idempotency key for retried imports.
    //
    // MySQL treats NULLs as distinct in a UNIQUE index, so every contact
    // created through the normal (non-import) path leaves both columns NULL
    // and is unaffected. For import-created contacts the pair is unique, which
    // makes inserting the same CSV row twice physically impossible — the last
    // line of defence behind the chunk transaction and the row checkpoint.
    await queryRunner.query(`
      ALTER TABLE \`contacts\`
        ADD COLUMN \`import_job_id\` INT UNSIGNED NULL,
        ADD COLUMN \`import_row_number\` INT UNSIGNED NULL,
        ADD UNIQUE KEY \`contacts_import_row_unique\` (\`import_job_id\`, \`import_row_number\`),
        ADD CONSTRAINT \`contacts_import_job_id_foreign\`
          FOREIGN KEY (\`import_job_id\`) REFERENCES \`import_jobs\` (\`id\`) ON DELETE SET NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`contacts\`
        DROP FOREIGN KEY \`contacts_import_job_id_foreign\`
    `);
    await queryRunner.query(`
      ALTER TABLE \`contacts\`
        DROP INDEX \`contacts_import_row_unique\`,
        DROP COLUMN \`import_row_number\`,
        DROP COLUMN \`import_job_id\`
    `);
    await queryRunner.query('DROP TABLE IF EXISTS `import_errors`');
    await queryRunner.query('DROP TABLE IF EXISTS `import_jobs`');
  }
}
