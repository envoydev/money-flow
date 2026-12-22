import type { Sums } from '../../core/api/records-query';
import type { CoreMessages } from '../../core/core.messages';
import { formatMoney } from '../../core/money';

export interface Figures {
  readonly currency: string;
  readonly incomeMinor: number;
  readonly spendMinor: number;
  /** Put into savings. */
  readonly savedMinor: number;
  /** Taken back out of savings. */
  readonly takenMinor: number;
  readonly leftMinor: number;
  /** What is left once the bills still waiting are paid. */
  readonly afterBillsMinor: number;
}

/**
 * Left = carried over + in - out - net put into savings. Money set aside for a pot is not taken off:
 * the pot's own spending is already in `out`.
 */
export function figuresOf(sums: Sums): Figures {
  const { savedMinor, takenMinor } = sums;
  const leftMinor =
    sums.carriedMinor + sums.incomeMinor - sums.spendMinor - savedMinor + takenMinor;
  return {
    currency: sums.currency,
    incomeMinor: sums.incomeMinor,
    spendMinor: sums.spendMinor,
    savedMinor,
    takenMinor,
    leftMinor,
    afterBillsMinor: leftMinor - sums.plannedMinor,
  };
}

/** The currency with the most money moving comes first, the others by code; two currencies are never added. */
export function figuresByCurrency(totals: readonly Sums[]): Figures[] {
  const activity = (figures: Figures): number => figures.incomeMinor + figures.spendMinor;
  return totals
    .map(figuresOf)
    .sort(
      (a, b) =>
        activity(b) - activity(a) ||
        (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0),
    );
}

export function money(
  minor: number,
  currency: string,
  exponents: ReadonlyMap<string, number>,
): string {
  return formatMoney(minor, exponents.get(currency) ?? 0, currency);
}

/** '19 Dec': a day without its year, for lists inside one period. */
export function shortDay(day: string, core: CoreMessages): string {
  const month = core.monthShortNames[Number(day.slice(5, 7)) - 1] ?? '';
  return `${Number(day.slice(8, 10))} ${month}`;
}

/** A whole percent of `part` in `whole`; 0 when there is no whole. */
export function percentOf(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}
