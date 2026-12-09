import type { BlockTotal, PeriodList } from '../api/api-types';
import { MONTH_PATTERN, formatDay, isDay, monthLabel } from '../dates';
import { formatAmount, formatMoney } from '../money';
import { CORE_EN, type CoreMessages } from '../core.messages';

export interface StartedPeriod {
  readonly start: string;
}

export interface PeriodQuery {
  readonly period?: string | null;
  readonly month?: string | null;
}

/** A sheet period is named by the month it starts in: 16 Oct - 15 Nov is 'October 2026'. */
export function periodTitle(start: string, m: CoreMessages = CORE_EN): string {
  return monthLabel(start.slice(0, 7), m);
}

export function periodRange(start: string, end: string, m: CoreMessages = CORE_EN): string {
  const dayAndMonth = (day: string): string => formatDay(day, m).split(' ').slice(0, 2).join(' ');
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

export function blockTitle(name: string | null, m: CoreMessages = CORE_EN): string {
  if (name === null) return m.noCategory;
  const [kind, rest] = name.split(/:(.*)/s);
  if ((kind === 'pot' || kind === 'savings') && rest !== undefined) {
    return kind === 'pot' ? m.pot(rest) : m.savings(rest);
  }
  const sheet = Object.entries(m.sheetTitles).find(([key]) => key === name)?.[1];
  if (sheet) return sheet;
  return /^[a-z]+$/.test(name) ? `${name[0]?.toUpperCase() ?? ''}${name.slice(1)}` : name;
}

const SUM_KEYS: readonly (keyof Omit<BlockTotal, 'currency'>)[] = [
  'income',
  'spend',
  'transfer',
  'carryOver',
  'planned',
];

/** One line per non-zero sum, such as 'Spend 12.50 UAH'. */
export function sumLines(
  totals: readonly BlockTotal[],
  exponents: ReadonlyMap<string, number>,
  m: CoreMessages = CORE_EN,
): string[] {
  return totals.flatMap((total) =>
    SUM_KEYS.filter((key) => total[key] !== 0).map((key) => {
      const exponent = exponents.get(total.currency);
      const amount =
        exponent === undefined ? String(total[key]) : formatAmount(total[key], exponent);
      return `${m.sumLabels[key]} ${amount} ${total.currency}`;
    }),
  );
}

export interface SumCard {
  readonly key: string;
  readonly title: string;
  readonly amount: string;
  readonly tone: 'income' | 'spend' | 'none';
}

/** One card per non-zero sum and currency over all the totals; kind first, currencies as first seen. */
export function sumCards(
  totals: readonly BlockTotal[],
  exponents: ReadonlyMap<string, number>,
  m: CoreMessages = CORE_EN,
): SumCard[] {
  const currencies = [...new Set(totals.map((total) => total.currency))];
  return SUM_KEYS.flatMap((key) =>
    currencies.flatMap((currency): SumCard[] => {
      const minor = totals
        .filter((total) => total.currency === currency)
        .reduce((sum, total) => sum + total[key], 0);
      if (minor === 0) return [];
      const tone = key === 'income' ? 'income' : key === 'spend' ? 'spend' : 'none';
      const amount = formatMoney(minor, exponents.get(currency) ?? 0, currency);
      return [{ key: `${key} ${currency}`, title: m.sumLabels[key], amount, tone }];
    }),
  );
}
