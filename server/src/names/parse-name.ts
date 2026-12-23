import { AppError } from '../http/errors.ts';
import { isFlagTag } from '../periods/category-kinds.ts';

export const MAX_NAME = 60;
/** The list filter's word for 'no category' and 'no label'; never a category name. */
export const NO_NAME = '-';

const NAME_SUBJECT = { category: 'A category', label: 'A label' } as const;

function nameTooLong(what: string, max: number): AppError {
  return new AppError(
    400,
    'validation_failed',
    `${what} must be at most ${max} characters.`,
    'name_too_long',
    { max },
  );
}

/** The Ukrainian text of a name, or null for none: a blank text is none. */
export function parseNameUk(value: string | null | undefined): string | null {
  const text = value?.trim() ?? '';
  if (text.length > MAX_NAME) throw nameTooLong('A Ukrainian name', MAX_NAME);
  return text === '' ? null : text;
}

export function parseName(
  value: string,
  kind: 'category' | 'label',
  max: number = MAX_NAME,
): string {
  const what = NAME_SUBJECT[kind];
  const name = value.trim();
  if (name.length === 0) {
    throw new AppError(400, 'validation_failed', `${what} must not be blank.`, 'name_blank');
  }
  if (name.length > max) throw nameTooLong(what, max);
  if (kind === 'category' && name === NO_NAME) {
    throw new AppError(
      400,
      'validation_failed',
      `'${NO_NAME}' is kept for records with no category.`,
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
