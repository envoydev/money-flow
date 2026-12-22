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

export function blockTitle(name: string | null, m: CoreMessages = CORE_EN): string {
  if (name === null) return m.noCategory;
  const [kind, rest] = name.split(/:(.*)/s);
  if ((kind === 'pot' || kind === 'savings') && rest !== undefined) return rest;
  const sheet = Object.entries(m.sheetTitles).find(([key]) => key === name)?.[1];
  if (sheet) return sheet;
  return /^[a-z]+$/.test(name) ? `${name[0]?.toUpperCase() ?? ''}${name.slice(1)}` : name;
}

/** The names a spend can use: a saving is filled by a move. */
export function withoutSavings(names: readonly string[]): string[] {
  return names.filter((name) => !name.startsWith('savings:'));
}

/** The text a field shows for a stored category: its title, told apart where `names` holds two with that title. */
export function categoryText(
  name: string,
  names: readonly string[],
  m: CoreMessages = CORE_EN,
): string {
  const title = blockTitle(name, m);
  const sameTitle = names.filter((other) => sameText(blockTitle(other, m), title));
  if (!sameTitle.includes(name)) return name;
  if (sameTitle.length === 1) return title;
  if (name.startsWith('pot:')) return m.asSpending(title);
  return name.startsWith('savings:') ? m.asSaving(title) : name;
}

/** The stored name behind a typed text; a text that names no category is a new one. */
export function categoryFromText(
  text: string,
  names: readonly string[],
  m: CoreMessages = CORE_EN,
): string {
  const typed = text.trim();
  return (
    names.find((name) => sameText(name, typed)) ??
    names.find((name) => sameText(categoryText(name, names, m), typed)) ??
    typed
  );
}

function sameText(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
