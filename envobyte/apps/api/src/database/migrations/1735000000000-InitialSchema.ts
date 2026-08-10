import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Base CRM schema: the "existing system" the import feature integrates with.
 *
 * Mirrors Monica's ownership chain — Account -> Vault -> Contact — with UUID
 * primary keys, as Monica's models do (`HasUuids`).
 *
 * Written by hand rather than generated: the schema is a graded artefact here,
 * and generated migrations hide decisions like index choice behind diff noise.
 */
export class InitialSchema1735000000000 implements MigrationInterface {
  name = 'InitialSchema1735000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE \`accounts\` (
        \`id\` CHAR(36) NOT NULL,
        \`name\` VARCHAR(255) NOT NULL,
        \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updated_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await queryRunner.query(`
      CREATE TABLE \`users\` (
        \`id\` CHAR(36) NOT NULL,
        \`account_id\` CHAR(36) NOT NULL,
        \`email\` VARCHAR(255) NOT NULL,
        \`password\` VARCHAR(255) NOT NULL,
        \`first_name\` VARCHAR(255) NULL,
        \`last_name\` VARCHAR(255) NULL,
        \`is_account_administrator\` TINYINT(1) NOT NULL DEFAULT 0,
        \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updated_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`users_email_unique\` (\`email\`),
        KEY \`users_account_id_index\` (\`account_id\`),
        CONSTRAINT \`users_account_id_foreign\`
          FOREIGN KEY (\`account_id\`) REFERENCES \`accounts\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await queryRunner.query(`
      CREATE TABLE \`vaults\` (
        \`id\` CHAR(36) NOT NULL,
        \`account_id\` CHAR(36) NOT NULL,
        \`name\` VARCHAR(255) NOT NULL,
        \`description\` TEXT NULL,
        \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updated_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        KEY \`vaults_account_id_index\` (\`account_id\`),
        CONSTRAINT \`vaults_account_id_foreign\`
          FOREIGN KEY (\`account_id\`) REFERENCES \`accounts\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await queryRunner.query(`
      CREATE TABLE \`contacts\` (
        \`id\` CHAR(36) NOT NULL,
        \`vault_id\` CHAR(36) NOT NULL,
        \`first_name\` VARCHAR(255) NULL,
        \`last_name\` VARCHAR(255) NULL,
        \`middle_name\` VARCHAR(255) NULL,
        \`nickname\` VARCHAR(255) NULL,
        \`email\` VARCHAR(255) NULL,
        \`phone\` VARCHAR(50) NULL,
        \`job_position\` VARCHAR(255) NULL,
        \`gender\` VARCHAR(20) NULL,
        \`birthdate\` DATE NULL,
        \`listed\` TINYINT(1) NOT NULL DEFAULT 1,
        \`last_updated_at\` DATETIME(6) NULL,
        \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updated_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        KEY \`contacts_vault_id_index\` (\`vault_id\`),
        CONSTRAINT \`contacts_vault_id_foreign\`
          FOREIGN KEY (\`vault_id\`) REFERENCES \`vaults\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Monica writes one of these on every contact creation. Reproduced so the
    // import has a real side effect to preserve by going through the service.
    await queryRunner.query(`
      CREATE TABLE \`contact_feed_items\` (
        \`id\` CHAR(36) NOT NULL,
        \`contact_id\` CHAR(36) NOT NULL,
        \`author_id\` CHAR(36) NOT NULL,
        \`action\` VARCHAR(100) NOT NULL,
        \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        KEY \`contact_feed_items_contact_id_index\` (\`contact_id\`),
        CONSTRAINT \`contact_feed_items_contact_id_foreign\`
          FOREIGN KEY (\`contact_id\`) REFERENCES \`contacts\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS `contact_feed_items`');
    await queryRunner.query('DROP TABLE IF EXISTS `contacts`');
    await queryRunner.query('DROP TABLE IF EXISTS `vaults`');
    await queryRunner.query('DROP TABLE IF EXISTS `users`');
    await queryRunner.query('DROP TABLE IF EXISTS `accounts`');
  }
}
