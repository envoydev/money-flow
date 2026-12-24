import type { Category } from './api/api-types';
import type { SavingsLine } from './api/savings-api';
import { categoryText, categoryTitle, type NameTexts } from './category-name/category-text';

/** The one place that paid: an account, a saving, or neither. */
export interface PaidFrom {
  readonly storageId: number | null;
  /** The stored name of the saving. */
  readonly saving: string | null;
}

const SAVING_VALUE = 'saving:';

/** The value of a select that offers accounts by their id and savings by their name. */
export function paidFromValue({ storageId, saving }: PaidFrom): string {
  return saving === null ? String(storageId ?? '') : `${SAVING_VALUE}${saving}`;
}

export function paidFromOf(value: string): PaidFrom {
  if (value.startsWith(SAVING_VALUE)) {
    return { storageId: null, saving: value.slice(SAVING_VALUE.length) };
  }
  return { storageId: value === '' ? null : Number(value), saving: null };
}

/** The names of the savings that hold the currency; a list of money set aside is none. */
export function savingsIn(lines: readonly SavingsLine[], currency: string): string[] {
  return lines
    .filter((line) => line.kind === 'savings' && line.currency === currency)
    .map(({ category }) => category);
}

/** The title of a saving, told apart from another saving with the same title. */
export function savingTitle(
  saving: string,
  categories: readonly Category[],
  texts: NameTexts,
): string {
  const savings = categories.filter(({ kind }) => kind === 'savings');
  return savings.some(({ name }) => name === saving)
    ? categoryText(saving, savings, texts)
    : categoryTitle(saving, texts);
}
