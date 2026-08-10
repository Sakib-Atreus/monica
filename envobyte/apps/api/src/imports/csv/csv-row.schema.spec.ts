import { collectRowErrors, csvRowSchema } from '@envobyte/shared';

/**
 * Row validation is the boundary between "bad data" and "broken import", so it
 * is worth pinning down directly rather than only through the import specs.
 */
describe('csvRowSchema', () => {
  function errorsFor(row: Record<string, string>): string[] {
    const result = csvRowSchema.safeParse(row);

    if (result.success) {
      return [];
    }

    return collectRowErrors(result.error).map((error) => error.message);
  }

  it('accepts a row with only a first name', () => {
    expect(csvRowSchema.safeParse({ first_name: 'Ada' }).success).toBe(true);
  });

  it('accepts a row named only by nickname', () => {
    expect(csvRowSchema.safeParse({ nickname: 'Ada' }).success).toBe(true);
  });

  it('rejects a row with no name at all', () => {
    expect(errorsFor({ email: 'nobody@example.test' })).toEqual([
      expect.stringContaining('at least one of first_name'),
    ]);
  });

  it('treats empty strings as absent rather than invalid', () => {
    // A CSV row pads missing values with empty strings; those are not errors.
    const result = csvRowSchema.safeParse({
      first_name: 'Ada',
      email: '',
      gender: '',
      birthdate: '',
    });

    expect(result.success).toBe(true);
    expect(result.success && result.data.email).toBeUndefined();
  });

  it('reports exactly one error for a malformed date', () => {
    expect(errorsFor({ first_name: 'Ada', birthdate: '31/12/1930' })).toEqual([
      expect.stringContaining('YYYY-MM-DD'),
    ]);
  });

  it('reports one error per offending column', () => {
    const messages = errorsFor({
      first_name: 'Ada',
      email: 'nope',
      gender: 'wizard',
    });

    expect(messages).toHaveLength(2);
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.stringContaining('email'),
        expect.stringContaining('gender'),
      ]),
    );
  });

  it('attributes each error to its column', () => {
    const result = csvRowSchema.safeParse({ first_name: 'Ada', email: 'nope' });

    expect(result.success).toBe(false);
    expect(!result.success && collectRowErrors(result.error)[0].column).toBe(
      'email',
    );
  });
});
