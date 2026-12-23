import pg from 'pg';
import { AppError } from './errors.ts';

export const MAX_AMOUNT = 999_999_999_999_999;
export const MAX_NOTE = 200;
export const ID_PATTERN = '^[1-9][0-9]{0,14}$';
/** The shape alone, for a route schema; `realDay` refuses a day such as 30 February. */
export const DAY_PATTERN = '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
export const FOREIGN_KEY_VIOLATION = '23503';
export const UNIQUE_VIOLATION = '23505';

const DAY_PARTS = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface PgError {
  readonly code: string;
  readonly constraint: string | undefined;
}

export function isRealDay(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DAY_PARTS.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= (lengths[month - 1] ?? 0);
}

export function realDay(value: string, name: string): string {
  if (!isRealDay(value))
    throw new AppError(400, 'validation_failed', `${name} must be a real day.`, 'not_a_day');
  return value;
}

export function pgErrorOf(error: unknown): PgError | undefined {
  if (!(error instanceof pg.DatabaseError) || error.code === undefined) return undefined;
  return { code: error.code, constraint: error.constraint };
}
