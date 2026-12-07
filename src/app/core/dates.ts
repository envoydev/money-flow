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

export const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function split(month: string): { year: number; month: number } {
  const match = MONTH_PATTERN.exec(month);
  if (!match) throw new Error(`not a month: ${month}`);
  return { year: Number(match[1]), month: Number(match[2]) };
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
