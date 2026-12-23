import { describe, expect, it } from 'vitest';
import { AppError } from '../http/errors.ts';
import { parseName } from './parse-name.ts';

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

  it('refuses a name past a shorter limit of its caller', () => {
    const refusal = refusalOf(() => parseName('x'.repeat(53), 'category', 52));
    expect(refusal.reason).toBe('name_too_long');
    expect(refusal.params).toEqual({ max: 52 });
  });

  it("refuses '-' as a category with category_reserved", () => {
    expect(refusalOf(() => parseName('-', 'category')).reason).toBe('category_reserved');
  });

  it.each(['Pot', 'savings', 'NOT_COUNTED'])('refuses the flag %s as a label', (name) => {
    expect(refusalOf(() => parseName(name, 'label')).reason).toBe('label_reserved');
  });

  it('keeps a label named like a sheet category', () => {
    expect(parseName('subscriptions', 'label')).toBe('subscriptions');
  });
});
