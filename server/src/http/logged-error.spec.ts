import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { errorLabel, loggedError } from './logged-error.ts';

const refusedRow = Object.assign(new pg.DatabaseError('violates check constraint', 7, 'error'), {
  name: 'error',
  code: '23514',
  constraint: 'records_amount_check',
  detail: 'Failing row contains (secret coffee, 4200).',
});

describe('loggedError', () => {
  it('names a database error by code and constraint and leaves out its row', () => {
    const logged = loggedError(refusedRow);

    expect(logged).toMatchObject({ code: '23514', constraint: 'records_amount_check' });
    expect(JSON.stringify(logged)).not.toContain('secret');
  });

  it('keeps the code of a system error and the cause', () => {
    const cause = Object.assign(new Error('no such file'), { code: 'ENOENT' });

    expect(loggedError(new Error('could not read', { cause }))).toMatchObject({
      message: 'could not read',
      cause: { message: 'no such file', code: 'ENOENT' },
    });
  });

  it('takes a value that is no error', () => {
    expect(loggedError('boom')).toMatchObject({ type: 'string', message: 'boom' });
  });
});

describe('errorLabel', () => {
  it.each([
    [refusedRow, 'database error 23514 on records_amount_check'],
    [Object.assign(new Error('/home/secret: no such file'), { code: 'ENOENT' }), 'Error ENOENT'],
    [new TypeError('secret coffee is not a function'), 'TypeError'],
    ['secret', 'string'],
  ])('names the error with no word of its message', (error, label) => {
    expect(errorLabel(error)).toBe(label);
  });
});
