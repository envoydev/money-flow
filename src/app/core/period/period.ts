import type { PeriodList } from '../api/api-types';
import { MONTH_PATTERN, formatDay, isDay, monthLabel } from '../dates';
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

/** The day a new record gets in a period: today when it holds today, else its first day. */
export function recordDay(list: PeriodList, period: string, today: string): string {
  const end =
    list.periods.find((candidate) => candidate.start === period)?.end ??
    (list.current.start === period ? list.current.end : undefined);
  return end !== undefined && period <= today && today <= end ? today : period;
}
