const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const MONTH_SHORT_NAMES = MONTH_NAMES.map((name) => name.slice(0, 3));

export const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

const DAY_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function split(month: string): { year: number; month: number } {
  const match = MONTH_PATTERN.exec(month);
  if (!match) throw new Error(`not a month: ${month}`);
  return { year: Number(match[1]), month: Number(match[2]) };
}

export function isDay(value: string): boolean {
  const match = DAY_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return new Date(Date.UTC(year, month - 1, day)).getUTCDate() === day;
}

export function localToday(): string {
  const now = new Date();
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1, 2)}-${pad(now.getDate(), 2)}`;
}

export function localMonth(): string {
  return localToday().slice(0, 7);
}

export function shiftMonth(month: string, by: number): string {
  const parts = split(month);
  const index = parts.year * 12 + (parts.month - 1) + by;
  return `${pad(Math.floor(index / 12), 4)}-${pad((index % 12) + 1, 2)}`;
}

export function monthLabel(month: string): string {
  const parts = split(month);
  return `${MONTH_NAMES[parts.month - 1] ?? ''} ${parts.year}`;
}

export function formatDay(day: string): string {
  const match = DAY_PATTERN.exec(day);
  if (!match) throw new Error(`not a day: ${day}`);
  return `${Number(match[3])} ${MONTH_SHORT_NAMES[Number(match[2]) - 1] ?? ''} ${match[1]}`;
}

export function formatPeriod(start: string, end: string): string {
  return `${formatDay(start)} - ${formatDay(end)}`;
}
