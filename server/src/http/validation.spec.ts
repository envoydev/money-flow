import { describe, expect, it } from 'vitest';
import { isRealDay, MAX_AMOUNT, pgErrorOf } from './validation.ts';

describe('isRealDay', () => {
  it.each([
    ['2024-02-29', true],
    ['2026-02-29', false],
    ['2026-04-31', false],
    ['2026-12-31', true],
    ['2026-1-01', false],
    [20260101, false],
  ])('%s is %s', (value, expected) => {
    expect(isRealDay(value)).toBe(expected);
  });
});

describe('pgErrorOf', () => {
  it('reads the code and the constraint of a database error', () => {
    expect(pgErrorOf({ code: '23503', constraint: 'records_storage_fkey' })).toEqual({
      code: '23503',
      constraint: 'records_storage_fkey',
    });
  });

  it('gives an undefined constraint when the error names none', () => {
    expect(pgErrorOf({ code: '23505' })).toEqual({ code: '23505', constraint: undefined });
  });

  it.each([['x'], [null], [undefined], [{ code: 23503 }], [new Error('boom')]])(
    'returns undefined for %s',
    (value) => {
      expect(pgErrorOf(value)).toBeUndefined();
    },
  );
});

describe('MAX_AMOUNT', () => {
  it('stays inside the safe integer range', () => {
    expect(Number.isSafeInteger(MAX_AMOUNT)).toBe(true);
  });
});
