import { describe, expect, it } from 'vitest';
import { AppError } from './errors.ts';
import { isRealDay, MAX_AMOUNT, parseName, pgErrorOf } from './validation.ts';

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

function refusalOf(run: () => unknown): AppError {
  try {
    run();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('parseName', () => {
  it('trims a name', () => {
    expect(parseName('  ZZ-Car ', 'category')).toBe('ZZ-Car');
  });

  it('refuses a blank category with name_blank', () => {
    const refusal = refusalOf(() => parseName('  ', 'category'));
    expect(refusal.reason).toBe('name_blank');
    expect(refusal.message).toBe('A category must not be blank.');
  });

  it('refuses a name past 60 characters with name_too_long', () => {
    const refusal = refusalOf(() => parseName('x'.repeat(61), 'label'));
    expect(refusal.reason).toBe('name_too_long');
    expect(refusal.params).toEqual({ max: 60 });
  });

  it("refuses '-' as a category with category_reserved", () => {
    expect(refusalOf(() => parseName('-', 'category')).reason).toBe('category_reserved');
  });

  it.each(['Pot', 'savings', 'NOT_COUNTED'])('refuses the flag %s as a label', (name) => {
    expect(refusalOf(() => parseName(name, 'label')).reason).toBe('label_reserved');
  });

  it('keeps a label named like a sheet block', () => {
    expect(parseName('subscriptions', 'label')).toBe('subscriptions');
  });
});
