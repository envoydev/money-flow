import { isRealDay, MAX_AMOUNT, MAX_NOTE } from '../http/validation.ts';
import { foldName } from '../names/names.ts';
import { parseName } from '../names/parse-name.ts';

const CURRENCIES = ['UAH', 'USD', 'EUR'] as const;
const DIRECTIONS = ['spend', 'income'] as const;
const MAX_LABELS = 10;
const MAX_BANK_REF = 100;

/** A payment that `tools.bank.compare` found in the bank and in no sheet, and that the user marked. */
export interface BankRow {
  readonly bankRef: string;
  readonly day: string;
  readonly amountMinor: number;
  readonly currency: (typeof CURRENCIES)[number];
  readonly direction: (typeof DIRECTIONS)[number];
  readonly note: string | null;
  readonly labels: readonly string[];
}

/** Its message names a row by its position and never shows what the row holds. */
export class BankFileError extends Error {}

function oneOf<T extends string>(known: readonly T[], value: unknown): T | undefined {
  return known.find((item) => item === value);
}

function labelsOf(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_LABELS) return undefined;
  const names = new Map<string, string>();
  for (const item of value) {
    if (typeof item !== 'string') return undefined;
    try {
      const name = parseName(item, 'label');
      if (!names.has(foldName(name))) names.set(foldName(name), name);
    } catch {
      // The refusal can hold the label, so the caller says only that a label is wrong.
      return undefined;
    }
  }
  return [...names.values()];
}

function parseRow(value: unknown, position: number): BankRow {
  const refuse = (what: string) => new BankFileError(`row ${position}: ${what}`);
  if (typeof value !== 'object' || value === null) throw refuse('it is not an object');
  const row: Readonly<Partial<Record<keyof BankRow, unknown>>> = value;
  const { bankRef, day, amountMinor, note } = row;
  if (typeof bankRef !== 'string' || bankRef === '' || bankRef.length > MAX_BANK_REF) {
    throw refuse('bankRef is not a bank id');
  }
  if (!isRealDay(day)) throw refuse('day is not a real day');
  if (
    typeof amountMinor !== 'number' ||
    !Number.isInteger(amountMinor) ||
    amountMinor < 1 ||
    amountMinor > MAX_AMOUNT
  ) {
    throw refuse('amountMinor is not a whole number above 0');
  }
  const currency = oneOf(CURRENCIES, row.currency);
  if (!currency) throw refuse(`currency is not one of ${CURRENCIES.join(', ')}`);
  const direction = oneOf(DIRECTIONS, row.direction);
  if (!direction) throw refuse(`direction is not one of ${DIRECTIONS.join(', ')}`);
  if (note !== null && (typeof note !== 'string' || note.trim().length > MAX_NOTE)) {
    throw refuse(`note is not a text of at most ${MAX_NOTE} characters`);
  }
  const labels = labelsOf(row.labels);
  if (!labels) throw refuse(`labels are not 1 to ${MAX_LABELS} names that a label can have`);
  return {
    bankRef,
    day,
    amountMinor,
    currency,
    direction,
    note: note?.trim() || null,
    labels,
  };
}

export function parseBankRows(text: string): readonly BankRow[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // The parser's message quotes the file.
    throw new BankFileError('it is not JSON');
  }
  if (!Array.isArray(value)) throw new BankFileError('it holds no list of rows');
  const rows = value.map((row, index) => parseRow(row, index + 1));
  const seen = new Set<string>();
  rows.forEach(({ bankRef }, index) => {
    if (seen.has(bankRef)) {
      throw new BankFileError(`row ${index + 1}: an earlier row has the same bankRef`);
    }
    seen.add(bankRef);
  });
  return rows;
}
