import request from 'supertest';

import { Contact } from '../src/contacts/entities/contact.entity';
import { ImportError } from '../src/imports/entities/import-error.entity';
import { ImportJob } from '../src/imports/entities/import-job.entity';
import {
  buildCsv,
  createImportFixture,
  createTestContext,
  CsvFixtureRow,
  fakeJob,
  login,
  seedAccount,
  SeededAccount,
  TestContext,
  truncateAll,
  validRows,
} from './support/test-app';

/**
 * Requirement 4 — Per-Row Error Isolation.
 *
 * Rows are laid out so every row number is known in advance, which lets the
 * assertions check that failures are attributed to the *right* row rather than
 * merely counted.
 */
const MIXED_ROWS: CsvFixtureRow[] = [
  // 1 — valid
  { first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.test' },
  // 2 — no name at all
  { email: 'nameless@example.test', phone: '+15550000' },
  // 3 — valid
  { first_name: 'Alan', last_name: 'Turing', email: 'alan@example.test' },
  // 4 — malformed email
  { first_name: 'Grace', last_name: 'Hopper', email: 'not-an-email' },
  // 5 — unsupported gender value
  { first_name: 'Katherine', last_name: 'Johnson', gender: 'wizard' },
  // 6 — unparseable birthdate
  { first_name: 'Edsger', last_name: 'Dijkstra', birthdate: '31/12/1930' },
  // 7 — valid
  { first_name: 'Barbara', last_name: 'Liskov', email: 'barbara@example.test' },
];

describe('Per-row error isolation', () => {
  let ctx: TestContext;
  let seeded: SeededAccount;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(async () => {
    await truncateAll(ctx.dataSource);
    seeded = await seedAccount(ctx.dataSource);
  });

  it('keeps importing valid rows after an invalid one, with exact counts', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(MIXED_ROWS),
    );

    await ctx.processor.process(fakeJob(record.id));

    const updated = await ctx.dataSource
      .getRepository(ImportJob)
      .findOneOrFail({ where: { id: record.id } });

    expect(updated.totalRows).toBe(7);
    expect(updated.processedRows).toBe(7);
    expect(updated.failedRows).toBe(4);
    // Rejected rows alone must not fail the import.
    expect(updated.status).toBe('completed');

    const contacts = await ctx.dataSource
      .getRepository(Contact)
      .find({ order: { importRowNumber: 'ASC' } });

    expect(contacts).toHaveLength(3);
    expect(contacts.map((contact) => contact.importRowNumber)).toEqual([
      1, 3, 7,
    ]);
    // Row 7 comes after four consecutive failures — proof the run continued.
    expect(contacts[2].firstName).toBe('Barbara');
  });

  it('records the row number and reason for every rejection', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(MIXED_ROWS),
    );

    await ctx.processor.process(fakeJob(record.id));

    const errors = await ctx.dataSource
      .getRepository(ImportError)
      .find({ order: { rowNumber: 'ASC' } });

    expect(errors.map((error) => error.rowNumber)).toEqual([2, 4, 5, 6]);

    const byRow = new Map(errors.map((error) => [error.rowNumber, error]));

    expect(byRow.get(2)!.errorMessage).toContain('first_name');
    expect(byRow.get(4)!.errorMessage).toContain('valid email');
    expect(byRow.get(4)!.columnName).toBe('email');
    expect(byRow.get(5)!.errorMessage).toContain('must be one of');
    expect(byRow.get(6)!.errorMessage).toContain('YYYY-MM-DD');

    // The original row is retained so the rejected-rows export can rebuild it.
    expect(byRow.get(4)!.rawRow).toMatchObject({ email: 'not-an-email' });
  });

  it('fails the import when no row could be imported', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv([
        { email: 'one@example.test' },
        { email: 'two@example.test' },
        { phone: '+15551234' },
      ]),
    );

    await ctx.processor.process(fakeJob(record.id));

    const updated = await ctx.dataSource
      .getRepository(ImportJob)
      .findOneOrFail({ where: { id: record.id } });

    expect(updated.status).toBe('failed');
    expect(updated.processedRows).toBe(3);
    expect(updated.failedRows).toBe(3);
    expect(updated.failureMessage).toContain('no contacts were imported');
    expect(await ctx.dataSource.getRepository(Contact).count()).toBe(0);
  });

  it('isolates failures that happen during contact creation, not just validation', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(validRows(5)),
    );

    // A row that passes validation but blows up when persisted: the third call
    // to the creation service throws a database-shaped error.
    const contactsService = ctx.processor['contacts'];
    const original = contactsService.create.bind(contactsService);
    let call = 0;

    const spy = jest
      .spyOn(contactsService, 'create')
      .mockImplementation(async (...args) => {
        call += 1;
        if (call === 3) {
          throw new Error('Deadlock found when trying to get lock');
        }
        return original(...args);
      });

    await ctx.processor.process(fakeJob(record.id));
    spy.mockRestore();

    const updated = await ctx.dataSource
      .getRepository(ImportJob)
      .findOneOrFail({ where: { id: record.id } });

    expect(updated.status).toBe('completed');
    expect(updated.processedRows).toBe(5);
    expect(updated.failedRows).toBe(1);
    expect(await ctx.dataSource.getRepository(Contact).count()).toBe(4);

    const error = await ctx.dataSource
      .getRepository(ImportError)
      .findOneOrFail({ where: { rowNumber: 3 } });

    expect(error.errorMessage).toContain('Deadlock');
  });

  it('exports rejected rows as a downloadable CSV', async () => {
    const record = await createImportFixture(
      ctx.dataSource,
      seeded,
      buildCsv(MIXED_ROWS),
    );
    const token = await login(ctx.app, seeded.user.email);

    await ctx.processor.process(fakeJob(record.id));

    const response = await request(ctx.app.getHttpServer())
      .get(`/api/import/${record.id}/errors.csv`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.headers['content-type']).toContain('text/csv');

    const lines = response.text.trim().split('\n');

    expect(lines[0]).toContain('row_number');
    expect(lines[0]).toContain('error_message');
    expect(lines).toHaveLength(5); // header + four rejected rows
    expect(response.text).toContain('not-an-email');
  });
});
