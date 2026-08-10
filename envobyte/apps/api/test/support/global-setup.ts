process.env.NODE_ENV = 'test';

/**
 * Runs once before the whole suite: applies migrations to the test schema.
 *
 * The suite deliberately runs against real MySQL 8 rather than sqlite. The
 * retry-safety guarantees being tested (chunk transactions, InnoDB statement
 * rollback, the UNIQUE index on contacts) are storage-engine behaviour — a
 * different engine would let the tests pass while the real system was broken.
 *
 * The import is dynamic so NODE_ENV is already set when the data source module
 * reads the environment.
 */
export default async function globalSetup(): Promise<void> {
  const { default: dataSource } = await import('../../src/database/data-source');

  await dataSource.initialize();
  await dataSource.runMigrations();
  await dataSource.destroy();

  // Clear anything a previous dev run left on the shared Redis, so the test
  // worker cannot pick up a stale job and run it against the test schema.
  const { Queue } = await import('bullmq');
  const { appConfig } = await import('../../src/config/configuration');
  const { IMPORT_QUEUE } = await import('../../src/imports/import.constants');

  const { redis } = appConfig();
  const queue = new Queue(IMPORT_QUEUE, {
    connection: { host: redis.host, port: redis.port },
  });

  await queue.obliterate({ force: true });
  await queue.close();
}
