import type { BlockTotal, PeriodList } from '../api/api-types';
import { MONTH_PATTERN, formatDay, isDay, monthLabel } from '../dates';
import { formatAmount } from '../money';

export interface StartedPeriod {
  readonly start: string;
}

export interface PeriodQuery {
  readonly period?: string | null;
  readonly month?: string | null;
}

/** A sheet period is named by the month it starts in: 16 Oct - 15 Nov is 'October 2026'. */
export function periodTitle(start: string): string {
  return monthLabel(start.slice(0, 7));
}

export function periodRange(start: string, end: string): string {
  const dayAndMonth = (day: string): string => formatDay(day).split(' ').slice(0, 2).join(' ');
  return `${dayAndMonth(start)} - ${dayAndMonth(end)}`;
}

export function periodForMonth<T extends StartedPeriod>(
  periods: readonly T[],
  month: string,
): T | undefined {
  return periods.find((period) => period.start.startsWith(`${month}-`));
}

/** The start a page shows: ?period, else the period starting in ?month, else today's period. */
export function selectedStart(
  query: PeriodQuery,
  list: PeriodList | undefined,
): string | undefined {
  if (query.period && isDay(query.period)) return query.period;
  if (list === undefined) return undefined;
  const month = query.month;
  const found =
    month && MONTH_PATTERN.test(month) ? periodForMonth(list.periods, month) : undefined;
  return found?.start ?? list.current.start;
}

const SHEET_TITLES: Readonly<Record<string, string>> = {
  carry_over: 'Carry over',
  cash_ledger: 'Cash ledger',
};

export function blockTitle(name: string | null): string {
  if (name === null) return 'No block';
  const [kind, rest] = name.split(/:(.*)/s);
  if ((kind === 'pot' || kind === 'savings') && rest !== undefined) {
    return `${kind === 'pot' ? 'Pot' : 'Savings'} ${rest}`;
  }
  const sheet = SHEET_TITLES[name];
  if (sheet) return sheet;
  return /^[a-z]+$/.test(name) ? `${name[0]?.toUpperCase() ?? ''}${name.slice(1)}` : name;
}

const SUM_LABELS: readonly (readonly [keyof Omit<BlockTotal, 'currency'>, string])[] = [
  ['income', 'Income'],
  ['spend', 'Spend'],
  ['transfer', 'Transfer'],
  ['carryOver', 'Carry-over'],
  ['planned', 'Planned'],
];

/** One line per non-zero sum, such as 'Spend 12.50 UAH'. */
export function sumLines(
  totals: readonly BlockTotal[],
  exponents: ReadonlyMap<string, number>,
): string[] {
  return totals.flatMap((total) =>
    SUM_LABELS.filter(([key]) => total[key] !== 0).map(([key, label]) => {
      const exponent = exponents.get(total.currency);
      const amount =
        exponent === undefined ? String(total[key]) : formatAmount(total[key], exponent);
      return `${label} ${amount} ${total.currency}`;
    }),
  );
}
