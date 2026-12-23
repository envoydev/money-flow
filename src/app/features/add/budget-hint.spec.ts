import { describe, expect, it } from 'vitest';
import type { Budget } from '../../core/api/budget-api';
import { budgetHint } from './budget-hint';

const BUDGET: Budget = {
  month: '2026-11',
  period: { start: '2026-11-16', end: '2026-12-15' },
  lines: [
    {
      category: 'ZZ-Car',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: 50000,
      spentMinor: 15000,
    },
    {
      category: 'ZZ-Car',
      categoryKind: 'custom',
      currency: 'USD',
      plannedMinor: 1000,
      spentMinor: 1200,
    },
    {
      category: 'ZZ-Gift',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: null,
      spentMinor: 3000,
    },
    { category: null, categoryKind: null, currency: 'UAH', plannedMinor: null, spentMinor: 100 },
  ],
};

describe('budgetHint', () => {
  it('matches the category ignoring case and around spaces', () => {
    expect(budgetHint(BUDGET, '  zz-car ', 'UAH')).toEqual({
      plannedMinor: 50000,
      spentMinor: 15000,
      leftMinor: 35000,
    });
  });

  it('gives a negative left past the plan', () => {
    expect(budgetHint(BUDGET, 'ZZ-Car', 'USD')?.leftMinor).toBe(-200);
  });

  it('has no left without a plan', () => {
    expect(budgetHint(BUDGET, 'ZZ-Gift', 'UAH')).toEqual({
      plannedMinor: null,
      spentMinor: 3000,
      leftMinor: null,
    });
  });

  it('matches nothing in another currency, for no category or with no budget', () => {
    expect(budgetHint(BUDGET, 'ZZ-Gift', 'USD')).toBeUndefined();
    expect(budgetHint(BUDGET, '', 'UAH')).toBeUndefined();
    expect(budgetHint(undefined, 'ZZ-Car', 'UAH')).toBeUndefined();
  });
});
