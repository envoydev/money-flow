import type pg from 'pg';
import { foldName } from '../names/names.ts';
import { type CategoryKind, SHEET_CATEGORIES } from '../periods/category-kinds.ts';
import type { ExtractedRecord, Extraction } from './extraction.ts';
import { countedInSheet, minorUnits } from './repository.ts';

export interface ImportedRecord {
  readonly extractId: string;
  readonly occurredOn: string | null;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly direction: string;
  readonly label: string | null;
  readonly category: string | null;
  /** What the category is in the database, or what the sheet marks the record as; null when it marks nothing. */
  readonly categoryKind: CategoryKind | null;
  readonly tags: readonly string[];
  readonly counted: boolean;
  /** The user set this record's category, labels and counted mark in the app, so those may differ from the sheet. */
  readonly classifiedByYou?: boolean;
  /** Marked as paid in the app: a spend here, still planned in its sheet. */
  readonly paidByYou?: boolean;
}

export interface ImportedBalance {
  readonly extractId: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly kind: string;
  readonly label: string | null;
}

export interface ImportedFlag {
  readonly extractId: string;
  readonly flag: string;
}

export interface Imported {
  readonly records: readonly ImportedRecord[];
  readonly balances: readonly ImportedBalance[];
  readonly flags: readonly ImportedFlag[];
  readonly tagsWithNoRecord: readonly string[];
}

export const RECORD_FIELDS = [
  'amount',
  'currency',
  'date',
  'period',
  'direction',
  'label',
  'category',
  'category kind',
  'tags',
  'counted',
] as const;
export type RecordField = (typeof RECORD_FIELDS)[number];
const BALANCE_FIELDS = ['amount', 'currency', 'period', 'kind', 'label'] as const;
type BalanceField = (typeof BALANCE_FIELDS)[number];
export const MISSING = 'missing in database';
export const EXTRA = 'only in database';

export interface Difference {
  readonly kind: 'record' | 'balance' | 'flag';
  readonly extractId: string;
  readonly field: RecordField | BalanceField | typeof MISSING | typeof EXTRA;
}

export interface Tally {
  readonly expected: number;
  readonly found: number;
  readonly matching: number;
}

export interface GroupSum {
  readonly count: number;
  readonly sumMinor: number;
}

export interface GroupDifference {
  readonly name: string;
  readonly direction: string;
  readonly currency: string;
  readonly expected: GroupSum;
  readonly found: GroupSum;
}

export interface GroupTotals {
  readonly groups: number;
  readonly differing: readonly GroupDifference[];
}

export interface CheckReport {
  readonly records: Tally;
  readonly balances: Tally;
  readonly flags: Tally;
  readonly differences: readonly Difference[];
  readonly categoryTotals: GroupTotals;
  readonly tagTotals: GroupTotals;
  readonly missingLabels: readonly ExtractedRecord[];
  readonly keptWhole: readonly ExtractedRecord[];
  readonly tagsWithNoRecord: readonly string[];
  readonly classifiedByYou: number;
  readonly paidByYou: number;
  readonly passed: boolean;
}

// The blocks tools/sheets labels (split_items.BLOCKS); every record there should carry a label.
const LABELLED_CATEGORIES: ReadonlySet<string> = new Set(['daily', 'mandatory']);
// The flag tools/sheets/split_items.py puts on a many-item row it could not split.
export const KEPT_WHOLE = 'a many-item row whose items do not add up to its amount';

interface Grouped {
  readonly name: string;
  readonly direction: string;
  readonly currency: string;
  readonly amountMinor: number;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((value) => right.has(value));
}

/** The database keeps one spelling per name; a name that differs only in case reads as the sheet's. */
function inSheetSpelling(found: ImportedRecord, sheet: ImportedRecord): ImportedRecord {
  const sheetTags = new Map(sheet.tags.map((tag) => [foldName(tag), tag]));
  const sameCategory =
    found.category !== null &&
    sheet.category !== null &&
    foldName(found.category) === foldName(sheet.category);
  return {
    ...found,
    category: sameCategory ? sheet.category : found.category,
    tags: found.tags.map((tag) => sheetTags.get(foldName(tag)) ?? tag),
  };
}

function recordDifferences(expected: ImportedRecord, found: ImportedRecord): RecordField[] {
  const checks: Record<RecordField, boolean> = {
    amount: expected.amountMinor === found.amountMinor,
    currency: expected.currency === found.currency,
    date: expected.occurredOn === found.occurredOn,
    period: expected.periodStart === found.periodStart && expected.periodEnd === found.periodEnd,
    direction: expected.direction === found.direction,
    label: expected.label === found.label,
    category: foldName(expected.category ?? '') === foldName(found.category ?? ''),
    'category kind': expected.categoryKind === null || expected.categoryKind === found.categoryKind,
    tags: sameSet(expected.tags.map(foldName), found.tags.map(foldName)),
    counted: expected.counted === found.counted,
  };
  return RECORD_FIELDS.filter((field) => !checks[field]);
}

function balanceDifferences(expected: ImportedBalance, found: ImportedBalance): BalanceField[] {
  const checks: Record<BalanceField, boolean> = {
    amount: expected.amountMinor === found.amountMinor,
    currency: expected.currency === found.currency,
    period: expected.periodStart === found.periodStart && expected.periodEnd === found.periodEnd,
    kind: expected.kind === found.kind,
    label: expected.label === found.label,
  };
  return BALANCE_FIELDS.filter((field) => !checks[field]);
}

function compareById<T extends { readonly extractId: string }>(
  kind: 'record' | 'balance',
  expected: readonly T[],
  found: readonly T[],
  fieldsOf: (expected: T, found: T) => Difference['field'][],
): { tally: Tally; differences: Difference[] } {
  const foundById = new Map(found.map((row) => [row.extractId, row]));
  const expectedIds = new Set(expected.map((row) => row.extractId));
  const differences: Difference[] = [];
  let matching = 0;
  for (const row of expected) {
    const other = foundById.get(row.extractId);
    if (other === undefined) {
      differences.push({ kind, extractId: row.extractId, field: MISSING });
      continue;
    }
    const fields = fieldsOf(row, other);
    if (fields.length === 0) matching += 1;
    differences.push(...fields.map((field) => ({ kind, extractId: row.extractId, field })));
  }
  for (const row of found) {
    if (!expectedIds.has(row.extractId)) {
      differences.push({ kind, extractId: row.extractId, field: EXTRA });
    }
  }
  return { tally: { expected: expected.length, found: found.length, matching }, differences };
}

function flagKey(flag: ImportedFlag): string {
  return `${flag.extractId}\u0000${flag.flag}`;
}

function compareFlags(
  expected: readonly ImportedFlag[],
  found: readonly ImportedFlag[],
): { tally: Tally; differences: Difference[] } {
  const foundKeys = new Set(found.map(flagKey));
  const expectedKeys = new Set(expected.map(flagKey));
  const differences: Difference[] = [
    ...expected
      .filter((flag) => !foundKeys.has(flagKey(flag)))
      .map((flag) => ({ kind: 'flag', extractId: flag.extractId, field: MISSING }) as const),
    ...found
      .filter((flag) => !expectedKeys.has(flagKey(flag)))
      .map((flag) => ({ kind: 'flag', extractId: flag.extractId, field: EXTRA }) as const),
  ];
  const matching = expected.filter((flag) => foundKeys.has(flagKey(flag))).length;
  return { tally: { expected: expected.length, found: found.length, matching }, differences };
}

type GroupKey = Omit<Grouped, 'amountMinor'>;

function keyOf(group: GroupKey): string {
  return `${group.name}\u0000${group.direction}\u0000${group.currency}`;
}

function totals(rows: readonly Grouped[]): Map<string, GroupSum> {
  const sums = new Map<string, GroupSum>();
  for (const row of rows) {
    const sum = sums.get(keyOf(row)) ?? { count: 0, sumMinor: 0 };
    sums.set(keyOf(row), { count: sum.count + 1, sumMinor: sum.sumMinor + row.amountMinor });
  }
  return sums;
}

function compareTotals(expected: readonly Grouped[], found: readonly Grouped[]): GroupTotals {
  const want = totals(expected);
  const have = totals(found);
  const empty: GroupSum = { count: 0, sumMinor: 0 };
  const groups = new Map([...expected, ...found].map((row) => [keyOf(row), row]));
  const differing: GroupDifference[] = [];
  for (const [key, group] of groups) {
    const expectedSum = want.get(key) ?? empty;
    const foundSum = have.get(key) ?? empty;
    if (expectedSum.count !== foundSum.count || expectedSum.sumMinor !== foundSum.sumMinor) {
      differing.push({
        name: group.name,
        direction: group.direction,
        currency: group.currency,
        expected: expectedSum,
        found: foundSum,
      });
    }
  }
  return { groups: want.size, differing };
}

function byCategory(records: readonly ImportedRecord[]): Grouped[] {
  return records.map((r) => ({
    name: r.category ?? '',
    direction: r.direction,
    currency: r.currency,
    amountMinor: r.amountMinor,
  }));
}

function byTag(records: readonly ImportedRecord[]): Grouped[] {
  return records.flatMap((r) =>
    [...new Set(r.tags)].map((name) => ({
      name,
      direction: r.direction,
      currency: r.currency,
      amountMinor: r.amountMinor,
    })),
  );
}

/** The kind the sheet marks a record with; a sheet category's tags hold the user's own labels too. */
function markedKind({ category, tags }: ExtractedRecord): CategoryKind | null {
  if (SHEET_CATEGORIES.some((name) => name === category)) return null;
  if (tags.includes('savings')) return 'savings';
  return tags.includes('pot') ? 'pot' : null;
}

function expectedOf(
  extraction: Extraction,
  exponents: ReadonlyMap<string, number>,
): Omit<Imported, 'tagsWithNoRecord'> {
  return {
    records: extraction.records.map((r) => ({
      extractId: r.id,
      occurredOn: r.date,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      amountMinor: minorUnits(exponents, `records.jsonl ${r.id}`, r.amount, r.currency),
      currency: r.currency,
      direction: r.direction,
      label: r.label,
      category: r.category,
      categoryKind: markedKind(r),
      tags: r.tags,
      counted: countedInSheet(r),
    })),
    balances: extraction.balances.map((b) => ({
      extractId: b.id,
      periodStart: b.periodStart,
      periodEnd: b.periodEnd,
      amountMinor: minorUnits(exponents, `balances.jsonl ${b.id}`, b.amount, b.currency),
      currency: b.currency,
      kind: b.kind,
      label: b.label,
    })),
    flags: extraction.flags.map((f) => ({ extractId: f.recordId, flag: f.flag })),
  };
}

export function compareImport(
  extraction: Extraction,
  imported: Imported,
  exponents: ReadonlyMap<string, number>,
): CheckReport {
  const expected = expectedOf(extraction, exponents);
  const sheetRecords = new Map(expected.records.map((r) => [r.extractId, r]));
  // A classified record is compared, and summed, with the category, labels and mark the sheet gave it.
  const asSheet = imported.records.map((found) => {
    const r = found.paidByYou ? { ...found, direction: 'planned' } : found;
    const sheet = sheetRecords.get(r.extractId);
    if (sheet === undefined) return r;
    return r.classifiedByYou
      ? {
          ...r,
          category: sheet.category,
          categoryKind: sheet.categoryKind,
          tags: sheet.tags,
          counted: sheet.counted,
        }
      : inSheetSpelling(r, sheet);
  });
  const records = compareById('record', expected.records, asSheet, recordDifferences);
  const balances = compareById('balance', expected.balances, imported.balances, balanceDifferences);
  const flags = compareFlags(expected.flags, imported.flags);
  const categoryTotals = compareTotals(byCategory(expected.records), byCategory(asSheet));
  const tagTotals = compareTotals(byTag(expected.records), byTag(asSheet));
  const keptWholeIds = new Set(
    extraction.flags.filter((f) => f.flag === KEPT_WHOLE).map((f) => f.recordId),
  );
  const differences = [...records.differences, ...balances.differences, ...flags.differences];
  return {
    records: records.tally,
    balances: balances.tally,
    flags: flags.tally,
    differences,
    categoryTotals,
    tagTotals,
    missingLabels: extraction.records.filter(
      (r) => LABELLED_CATEGORIES.has(r.category) && r.tags.every((tag) => tag === r.category),
    ),
    keptWhole: extraction.records.filter((r) => keptWholeIds.has(r.id)),
    tagsWithNoRecord: imported.tagsWithNoRecord,
    classifiedByYou: imported.records.filter((r) => r.classifiedByYou).length,
    paidByYou: imported.records.filter((r) => r.paidByYou).length,
    passed:
      differences.length === 0 &&
      categoryTotals.differing.length === 0 &&
      tagTotals.differing.length === 0,
  };
}

/** The first line of a failed check: counts only, never a label or an amount. */
export function failureSummary(report: CheckReport): string {
  const of = (kind: Difference['kind']): number =>
    report.differences.filter((difference) => difference.kind === kind).length;
  return (
    `check did not pass (${of('record')} records, ${of('balance')} balances, ${of('flag')} flags, ` +
    `${report.categoryTotals.differing.length} category totals and ` +
    `${report.tagTotals.differing.length} label totals differ)`
  );
}

export async function readExponents(client: pg.ClientBase): Promise<Map<string, number>> {
  const { rows } = await client.query<{ code: string; exponent: number }>(
    'SELECT code, exponent FROM currencies',
  );
  return new Map(rows.map((row) => [row.code, row.exponent]));
}

// Only imported rows (linked to a source cell) are read: a record typed in the app is no difference.
export async function readImported(client: pg.ClientBase, userId: number): Promise<Imported> {
  const { rows: records } = await client.query<ImportedRecord>(
    `SELECT c.extract_id AS "extractId", r.occurred_on AS "occurredOn",
            r.period_start AS "periodStart", r.period_end AS "periodEnd",
            r.amount_minor AS "amountMinor", r.currency, r.direction, r.label, r.counted,
            cat.name AS category, cat.kind AS "categoryKind",
            COALESCE(array_agg(t.name) FILTER (WHERE t.name IS NOT NULL), '{}') AS tags,
            r.user_classified_at IS NOT NULL AS "classifiedByYou",
            r.paid_on IS NOT NULL AS "paidByYou"
     FROM records r
     JOIN source_cells c ON c.id = r.source_cell_id
     LEFT JOIN categories cat ON cat.id = r.category_id
     LEFT JOIN record_tags rt ON rt.record_id = r.id
     LEFT JOIN tags t ON t.id = rt.tag_id
     WHERE r.user_id = $1
     GROUP BY r.id, c.extract_id, cat.name, cat.kind`,
    [userId],
  );
  const { rows: balances } = await client.query<ImportedBalance>(
    `SELECT c.extract_id AS "extractId", b.period_start AS "periodStart",
            b.period_end AS "periodEnd", b.amount_minor AS "amountMinor", b.currency,
            b.kind, b.label
     FROM balances b
     JOIN source_cells c ON c.id = b.source_cell_id
     WHERE b.user_id = $1`,
    [userId],
  );
  const { rows: flags } = await client.query<ImportedFlag>(
    `SELECT c.extract_id AS "extractId", f.flag
     FROM record_flags f
     JOIN records r ON r.id = f.record_id
     JOIN source_cells c ON c.id = r.source_cell_id
     WHERE f.user_id = $1`,
    [userId],
  );
  const { rows: unused } = await client.query<{ name: string }>(
    `SELECT t.name FROM tags t
     WHERE t.user_id = $1
       AND NOT EXISTS (SELECT 1 FROM record_tags rt WHERE rt.tag_id = t.id)
     ORDER BY t.name`,
    [userId],
  );
  return { records, balances, flags, tagsWithNoRecord: unused.map((row) => row.name) };
}

/** Compares what the open transaction holds for the user with the extraction. */
export async function checkLoaded(
  client: pg.ClientBase,
  userId: number,
  extraction: Extraction,
): Promise<CheckReport> {
  return compareImport(extraction, await readImported(client, userId), await readExponents(client));
}
