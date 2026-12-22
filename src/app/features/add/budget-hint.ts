import type { Budget } from '../../core/api/budget-api';

export interface BudgetHint {
  readonly plannedMinor: number | null;
  readonly spentMinor: number;
  /** Negative past the plan; null with no plan. */
  readonly leftMinor: number | null;
}

/** The month's plan and spending for a typed category, matched as the server matches names: ignoring case. */
export function budgetHint(
  budget: Budget | undefined,
  category: string,
  currency: string,
): BudgetHint | undefined {
  const name = category.trim().toLowerCase();
  if (budget === undefined || name === '') return undefined;
  const line = budget.lines.find(
    (candidate) => candidate.currency === currency && candidate.category?.toLowerCase() === name,
  );
  if (line === undefined) return undefined;
  const { plannedMinor, spentMinor } = line;
  return {
    plannedMinor,
    spentMinor,
    leftMinor: plannedMinor === null ? null : plannedMinor - spentMinor,
  };
}
