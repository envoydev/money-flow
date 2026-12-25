import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isRealDay, MAX_AMOUNT } from '../http/validation.ts';
import { type Direction, DIRECTIONS } from '../records/repository.ts';
import { STORAGE_KINDS } from '../storages/repository.ts';
import type { BankBalance, PaidFrom, PaidSpend } from './paid-from.ts';

// Errors name a file, an extract id (a hash) and a field - never a cell value or label, which are private.
export class ExtractionError extends Error {
  override name = 'ExtractionError';
}

export interface SourceRef {
  readonly file: string;
  readonly sheet: string;
  readonly range: string;
  readonly item: number;
}

export interface ExtractedRecord {
  readonly id: string;
  readonly date: string | null;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly amount: string;
  readonly currency: string;
  readonly direction: Direction;
  readonly label: string | null;
  readonly category: string;
  readonly tags: readonly string[];
  readonly source: SourceRef;
}

export interface ExtractedBalance {
  readonly id: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly amount: string;
  readonly currency: string;
  readonly kind: string;
  readonly label: string | null;
  readonly source: SourceRef;
}

export interface RecordFlag {
  readonly recordId: string;
  readonly flag: string;
}

export interface SkippedCell extends Omit<SourceRef, 'item'> {
  readonly seen: string;
  readonly question: string;
}

export const TOTAL_STATUSES = ['pass', 'fail', 'unverifiable'] as const;

export interface SheetTotal {
  readonly file: string;
  readonly sheet: string;
  readonly cell: string;
  readonly status: (typeof TOTAL_STATUSES)[number];
  readonly cached: string | null;
  readonly expected: string | null;
  readonly difference: string | null;
  readonly leftOut: number;
  readonly reason: string;
}

export interface SourceFile {
  readonly path: string;
  readonly sha256: string;
  readonly layoutGroup: string;
}

export interface TotalMismatch {
  readonly file: string;
  readonly failing: readonly string[];
}

export interface Extraction {
  readonly records: readonly ExtractedRecord[];
  readonly balances: readonly ExtractedBalance[];
  readonly flags: readonly RecordFlag[];
  readonly skipped: readonly SkippedCell[];
  readonly files: readonly SourceFile[];
  readonly mismatches: readonly TotalMismatch[];
  readonly totals: readonly SheetTotal[];
  /** Nothing when the banks were never compared with the sheets. */
  readonly paidFrom: PaidFrom | null;
}

const AMOUNT = /^(-?)([0-9]+)(?:\.([0-9]+))?$/;
const CURRENCY = /^[A-Z]{3}$/;
const LAYOUT_GROUP = /^L[0-9]{2}$/;

export function toMinor(amount: string, exponent: number): number {
  const match = AMOUNT.exec(amount);
  const fraction = match?.[3] ?? '';
  if (!match || fraction.length > exponent) {
    throw new RangeError(`not an amount with at most ${exponent} decimals`);
  }
  const digits = `${match[2]}${fraction.padEnd(exponent, '0')}`;
  const magnitude = Number(digits);
  if (!Number.isSafeInteger(magnitude) || magnitude > MAX_AMOUNT) {
    throw new RangeError('amount above the largest allowed');
  }
  return match[1] === '-' && magnitude !== 0 ? -magnitude : magnitude;
}

type Fields = Readonly<Record<string, unknown>>;

class Reader {
  readonly #where: string;
  readonly #fields: Fields;

  constructor(where: string, value: unknown) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new ExtractionError(`${where}: not an object`);
    }
    this.#where = where;
    this.#fields = value as Fields;
  }

  #fail(field: string): never {
    throw new ExtractionError(`${this.#where}: bad ${field}`);
  }

  text(field: string): string {
    const value = this.#fields[field];
    return typeof value === 'string' ? value : this.#fail(field);
  }

  optionalText(field: string): string | null {
    const value = this.#fields[field];
    if (value === undefined || value === null) return null;
    return typeof value === 'string' ? value : this.#fail(field);
  }

  nullableText(field: string): string | null {
    return this.#fields[field] === null ? null : this.text(field);
  }

  flag(field: string): boolean {
    const value = this.#fields[field];
    return typeof value === 'boolean' ? value : this.#fail(field);
  }

  day(field: string): string {
    const value = this.#fields[field];
    return isRealDay(value) ? value : this.#fail(field);
  }

  optionalDay(field: string): string | null {
    const value = this.#fields[field];
    if (value === null) return null;
    return isRealDay(value) ? value : this.#fail(field);
  }

  matching(field: string, pattern: RegExp): string {
    const value = this.#fields[field];
    return typeof value === 'string' && pattern.test(value) ? value : this.#fail(field);
  }

  oneOf<T extends string>(field: string, allowed: readonly T[]): T {
    const value = this.#fields[field];
    return allowed.find((candidate) => candidate === value) ?? this.#fail(field);
  }

  nullableOneOf<T extends string>(field: string, allowed: readonly T[]): T | null {
    return this.#fields[field] === null ? null : this.oneOf(field, allowed);
  }

  texts(field: string): readonly string[] {
    const value = this.#fields[field];
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
      return this.#fail(field);
    }
    return value;
  }

  has(field: string): boolean {
    return this.#fields[field] !== undefined;
  }

  isNull(field: string): boolean {
    return this.#fields[field] === null;
  }

  list(field: string): readonly unknown[] {
    const value = this.#fields[field];
    return Array.isArray(value) ? value : this.#fail(field);
  }

  optionalCount(field: string): number {
    const value = this.#fields[field];
    if (value === undefined) return 0;
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
      ? value
      : this.#fail(field);
  }

  amountMinor(field: string): number {
    const value = this.#fields[field];
    return typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= MAX_AMOUNT
      ? value
      : this.#fail(field);
  }

  child(field: string): Reader {
    return new Reader(`${this.#where} ${field}`, this.#fields[field]);
  }
}

async function readOptionalText(dir: string, name: string): Promise<string | null> {
  try {
    return await readFile(join(dir, name), 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
}

async function readText(dir: string, name: string, missing: string): Promise<string> {
  const text = await readOptionalText(dir, name);
  if (text === null) throw new ExtractionError(missing);
  return text;
}

function parseJson(name: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // The parser's own message quotes the text around the mistake.
    throw new ExtractionError(`${name}: not valid JSON`);
  }
}

async function readJsonLines(dir: string, name: string): Promise<readonly unknown[]> {
  const text = await readText(dir, name, `${name} is missing - run -m tools.sheets.extract first`);
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, index) => parseJson(`${name} line ${index + 1}`, line));
}

async function readJson(dir: string, name: string, missing: string): Promise<Reader> {
  return new Reader(name, parseJson(name, await readText(dir, name, missing)));
}

function source(reader: Reader): SourceRef {
  const ref = reader.child('source');
  return {
    file: ref.text('file'),
    sheet: ref.text('sheet'),
    range: ref.text('range'),
    item: ref.optionalCount('item'),
  };
}

function itemWhere(name: string, item: unknown, index: number): string {
  const id =
    typeof item === 'object' && item !== null && 'id' in item && typeof item.id === 'string'
      ? item.id
      : `line ${index + 1}`;
  return `${name} ${id}`;
}

function toRecord(item: unknown, index: number): ExtractedRecord {
  const r = new Reader(itemWhere('records.jsonl', item, index), item);
  return {
    id: r.text('id'),
    date: r.optionalDay('date'),
    periodStart: r.day('period_start'),
    periodEnd: r.day('period_end'),
    amount: r.matching('amount', AMOUNT),
    currency: r.matching('currency', CURRENCY),
    direction: r.oneOf('direction', DIRECTIONS),
    label: r.optionalText('label'),
    category: r.text('category'),
    tags: r.texts('tags'),
    source: source(r),
  };
}

function toBalance(item: unknown, index: number): ExtractedBalance {
  const r = new Reader(itemWhere('balances.jsonl', item, index), item);
  return {
    id: r.text('id'),
    periodStart: r.day('period_start'),
    periodEnd: r.day('period_end'),
    amount: r.matching('amount', AMOUNT),
    currency: r.matching('currency', CURRENCY),
    kind: r.text('kind'),
    label: r.optionalText('label'),
    source: source(r),
  };
}

const PAID_FROM = 'paid-from.json';
const COMPARE_AGAIN = 'run tools.bank.compare again';

/** An id is an address, so a row added above moves it: each entry has to repeat what its spend says. */
function toPaidSpends(
  items: readonly unknown[],
  accountKeys: readonly string[],
  records: readonly ExtractedRecord[],
): PaidSpend[] {
  const open = new Map(records.filter((r) => r.direction === 'spend').map((r) => [r.id, r]));
  const spends = items.map((item, index): PaidSpend => {
    const where = itemWhere(PAID_FROM, item, index);
    const entry = new Reader(where, item);
    const recordId = entry.text('id');
    const [day, amount, note] = [
      entry.optionalDay('day'),
      entry.text('amount'),
      entry.nullableText('note'),
    ];
    const spend = open.get(recordId);
    if (spend?.date !== day || spend.amount !== amount || spend.label !== note) {
      throw new ExtractionError(
        `${where}: not a spend of records.jsonl as it is now - ${COMPARE_AGAIN}`,
      );
    }
    open.delete(recordId);
    const account = entry.nullableOneOf('account', accountKeys);
    const basis = entry.nullableOneOf('basis', ['bank', 'guess']);
    if ((account === null) !== (basis === null)) throw new ExtractionError(`${where}: bad basis`);
    return { recordId, account, basis };
  });
  const [missing] = open.keys();
  if (missing !== undefined) {
    throw new ExtractionError(`${PAID_FROM}: no entry for ${missing} - ${COMPARE_AGAIN}`);
  }
  return spends;
}

function toBankBalance(account: Reader, where: string): BankBalance | null {
  if (!account.has('balance')) {
    throw new ExtractionError(`${where}: no balance - ${COMPARE_AGAIN}`);
  }
  if (account.isNull('balance')) return null;
  const balance = account.child('balance');
  return {
    currency: balance.matching('currency', CURRENCY),
    amountMinor: balance.amountMinor('amountMinor'),
    asOf: balance.day('asOf'),
  };
}

async function readPaidFrom(
  dir: string,
  records: readonly ExtractedRecord[],
): Promise<PaidFrom | null> {
  const text = await readOptionalText(dir, PAID_FROM);
  if (text === null) return null;
  const file = new Reader(PAID_FROM, parseJson(PAID_FROM, text));
  const accounts = file.list('accounts').map((item, index) => {
    const where = `${PAID_FROM} account ${index + 1}`;
    const account = new Reader(where, item);
    return {
      key: account.text('key'),
      name: account.text('name'),
      kind: account.oneOf('kind', STORAGE_KINDS),
      closed: account.flag('closed'),
      balance: toBankBalance(account, where),
    };
  });
  const keys = accounts.map((account) => account.key);
  const bankRows = file.list('bankRows').map((item, index) => {
    const row = new Reader(`${PAID_FROM} bank row ${index + 1}`, item);
    return {
      bankRef: row.text('bankRef'),
      account: row.oneOf('account', keys),
      basis: row.oneOf('basis', ['bank', 'chosen']),
    };
  });
  return { accounts, spends: toPaidSpends(file.list('records'), keys, records), bankRows };
}

export async function readExtraction(dir: string): Promise<Extraction> {
  const records = (await readJsonLines(dir, 'records.jsonl')).map(toRecord);
  if (records.length === 0) {
    throw new ExtractionError('records.jsonl has no rows - run -m tools.sheets.extract first');
  }
  const balances = (await readJsonLines(dir, 'balances.jsonl')).map(toBalance);

  const recordIds = new Set(records.map((record) => record.id));
  const flags: RecordFlag[] = [];
  const skippedByCell = new Map<string, SkippedCell>();
  for (const [index, item] of (await readJsonLines(dir, 'unknowns.jsonl')).entries()) {
    const u = new Reader(`unknowns.jsonl line ${index + 1}`, item);
    const recordId = u.optionalText('record_id');
    const seen = u.text('seen');
    if (recordId === null) {
      const { file, sheet, range } = source(u);
      const question = u.text('unclear');
      const key = JSON.stringify([file, sheet, range]);
      const earlier = skippedByCell.get(key);
      skippedByCell.set(
        key,
        earlier === undefined
          ? { file, sheet, range, seen, question }
          : {
              ...earlier,
              seen: `${earlier.seen}; ${seen}`,
              question: `${earlier.question}; ${question}`,
            },
      );
    } else if (recordIds.has(recordId)) {
      flags.push({ recordId, flag: seen });
    } else {
      throw new ExtractionError(
        `unknowns.jsonl line ${index + 1}: record ${recordId} is not in records.jsonl`,
      );
    }
  }

  const skipped = [...skippedByCell.values()];

  const groupOf = new Map<string, string>();
  const layouts = await readJson(
    dir,
    'layouts.json',
    'layouts.json is missing - run -m tools.sheets.layouts first',
  );
  for (const [index, item] of layouts.list('groups').entries()) {
    const group = new Reader(`layouts.json group ${index + 1}`, item);
    const id = group.matching('id', LAYOUT_GROUP);
    for (const file of group.texts('files')) groupOf.set(file, id);
  }
  const hashOf = new Map<string, string>();
  const manifestName = 'inventory/manifest.json';
  const manifest = await readJson(
    dir,
    manifestName,
    `${manifestName} is missing - run -m tools.sheets.inventory first`,
  );
  for (const [index, item] of manifest.list('files').entries()) {
    const entry = new Reader(`${manifestName} file ${index + 1}`, item);
    hashOf.set(entry.text('file'), entry.text('sha256'));
  }

  const paths = [...new Set([...records, ...balances].map((item) => item.source.file))];
  const files = paths.map((path, index): SourceFile => {
    const layoutGroup = groupOf.get(path);
    if (layoutGroup === undefined) {
      throw new ExtractionError(`source file ${index + 1}: in no layout group of layouts.json`);
    }
    const sha256 = hashOf.get(path);
    if (sha256 === undefined) {
      throw new ExtractionError(`source file ${index + 1}: not in ${manifestName}`);
    }
    return { path, sha256, layoutGroup };
  });

  const reconciliation = await readJson(
    dir,
    'reconciliation.json',
    'reconciliation.json is missing - run -m tools.sheets.reconcile first',
  );
  const entries = reconciliation
    .list('files')
    .map((item, index) => new Reader(`reconciliation.json file ${index + 1}`, item));
  const mismatches = entries.flatMap((entry): TotalMismatch[] =>
    entry.text('status') === 'fail'
      ? [{ file: entry.text('file'), failing: entry.texts('failing') }]
      : [],
  );
  const totals = entries.flatMap((entry, index): SheetTotal[] => {
    if (!entry.has('totals')) {
      throw new ExtractionError(
        `reconciliation.json file ${index + 1}: no totals - run -m tools.sheets.reconcile again`,
      );
    }
    const file = entry.text('file');
    return entry.list('totals').map((item, at) => {
      const t = new Reader(`reconciliation.json file ${index + 1} total ${at + 1}`, item);
      return {
        file,
        sheet: t.text('sheet'),
        cell: t.text('cell'),
        status: t.oneOf('status', TOTAL_STATUSES),
        cached: t.optionalText('cached'),
        expected: t.optionalText('expected'),
        difference: t.optionalText('difference'),
        leftOut: t.optionalCount('left_out'),
        reason: t.text('reason'),
      };
    });
  });

  const paidFrom = await readPaidFrom(dir, records);
  return { records, balances, flags, skipped, files, mismatches, totals, paidFrom };
}
