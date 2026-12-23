import { MAX_NOTE } from '../http/validation.ts';

const MAX_ORIGINAL = 500;

/** A stored note or balance name, byte for byte, and the Ukrainian text that the app shows for it. */
export interface TextTranslation {
  readonly original: string;
  readonly uk: string;
}

/** Its message names a row by its position and never shows what the row holds. */
export class TextsFileError extends Error {}

const isOriginal = (text: unknown): text is string =>
  typeof text === 'string' && text !== '' && text.length <= MAX_ORIGINAL;

const isShownText = (text: unknown): text is string =>
  typeof text === 'string' && text !== '' && text.length <= MAX_NOTE && text === text.trim();

/** Whether the table takes the pair; a Ukrainian text also fits the note field of the app. */
export function fitsLimits({ original, uk }: TextTranslation): boolean {
  return isOriginal(original) && isShownText(uk);
}

function parseRow(value: unknown, position: number): TextTranslation {
  const refuse = (what: string) => new TextsFileError(`row ${position}: ${what}`);
  if (typeof value !== 'object' || value === null) throw refuse('it is not an object');
  const { original, uk }: Readonly<Partial<Record<keyof TextTranslation, unknown>>> = value;
  if (!isOriginal(original)) {
    throw refuse(`original is not a text of 1 to ${MAX_ORIGINAL} characters`);
  }
  if (!isShownText(uk)) {
    throw refuse(`uk is not a text of 1 to ${MAX_NOTE} characters with no space at an end`);
  }
  return { original, uk };
}

export function parseTexts(text: string): readonly TextTranslation[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // The parser's message quotes the file.
    throw new TextsFileError('it is not JSON');
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new TextsFileError('it holds no list of texts');
  }
  const rows = value.map((row, index) => parseRow(row, index + 1));
  const seen = new Set<string>();
  rows.forEach(({ original }, index) => {
    if (seen.has(original)) {
      throw new TextsFileError(`row ${index + 1}: an earlier row has the same original`);
    }
    seen.add(original);
  });
  return rows;
}
