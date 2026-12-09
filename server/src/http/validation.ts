import { isFlagTag } from '../periods/blocks.ts';
import { AppError } from './errors.ts';

export const MAX_AMOUNT = 999_999_999_999_999;
export const MAX_NAME = 60;
/** The list filter's word for 'no category'; never a category name. */
export const NO_BLOCK = '-';
export const ID_PATTERN = '^[1-9][0-9]{0,14}$';

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface PgError {
  readonly code: string;
  readonly constraint: string | undefined;
}

export function isRealDay(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DAY_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= (lengths[month - 1] ?? 0);
}

export function pgErrorOf(error: unknown): PgError | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  if (typeof error.code !== 'string') return undefined;
  const constraint =
    'constraint' in error && typeof error.constraint === 'string' ? error.constraint : undefined;
  return { code: error.code, constraint };
}

const NAME_SUBJECT = { category: 'A category', label: 'A label' } as const;

export function parseName(value: string, kind: 'category' | 'label'): string {
  const what = NAME_SUBJECT[kind];
  const name = value.trim();
  if (name.length === 0) {
    throw new AppError(400, 'validation_failed', `${what} must not be blank.`, 'name_blank');
  }
  if (name.length > MAX_NAME) {
    throw new AppError(
      400,
      'validation_failed',
      `${what} must be at most ${MAX_NAME} characters.`,
      'name_too_long',
      { max: MAX_NAME },
    );
  }
  if (kind === 'category' && name === NO_BLOCK) {
    throw new AppError(
      400,
      'validation_failed',
      `'${NO_BLOCK}' is kept for records with no category.`,
      'category_reserved',
    );
  }
  if (kind === 'label' && isFlagTag(name)) {
    throw new AppError(
      400,
      'validation_failed',
      `'${name}' is kept for the sheets' own flags.`,
      'label_reserved',
    );
  }
  return name;
}
