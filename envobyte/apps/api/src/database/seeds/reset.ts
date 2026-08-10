import 'reflect-metadata';

import dataSource from '../data-source';

/**
 * Truncates every application table, leaving the schema and migration history
 * intact. Foreign key checks are disabled for the duration because the tables
 * reference each other in a cycle-free but order-sensitive way.
 */
export async function truncateAll(): Promise<void> {
  const tables = [
    'import_errors',
    'import_jobs',
    'contact_feed_items',
    'contacts',
    'vaults',
    'users',
    'accounts',
  ];

  await dataSource.query('SET FOREIGN_KEY_CHECKS = 0');

  for (const table of tables) {
    await dataSource.query(`TRUNCATE TABLE \`${table}\``);
  }

  await dataSource.query('SET FOREIGN_KEY_CHECKS = 1');
}

if (require.main === module) {
  dataSource
    .initialize()
    .then(truncateAll)
    .then(() => {
      console.log('All application tables truncated.');
      return dataSource.destroy();
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}
