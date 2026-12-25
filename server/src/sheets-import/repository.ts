import type pg from 'pg';
import { rollback } from '../db/transaction.ts';
import { ensureCategories, ensureTags, foldName } from '../names/names.ts';
import { SHEET_CATEGORIES } from '../periods/category-kinds.ts';
import { reperiodAppRecords } from '../periods/repository.ts';
import { translateKnownWordings } from '../translations/known-wordings.ts';
import { placeCells, type StoredCell } from './cells.ts';
import { type Double, findBankDoubles, findDoubles } from './doubles.ts';
import { ExtractionError, toMinor, type ExtractedRecord, type Extraction } from './extraction.ts';
import { readLastImport } from './last-import.ts';
import { freshRecords, placeMarks, type SheetRecord } from './marks.ts';
import {
  countPaidFrom,
  keepChosenAccounts,
  namePaidFrom,
  readChosenAccounts,
  type AccountCounts,
  type PaidFromCounts,
} from './paid-from.ts';

export interface ImportCounts {
  readonly records: number;
  readonly balances: number;
  readonly flags: number;
  readonly categories: number;
  readonly tags: number;
  readonly cellsToSettle: number;
  readonly totalsFailing: number;
  readonly classificationsKept: number;
  readonly classificationsLost: number;
  readonly settledCellsGone: number;
  /** Settled cells that are open again, because the sheet moved and their new place is not clear. */
  readonly settledCellsReopened: number;
  readonly paidBillsKept: number;
  readonly paidFrom: PaidFromCounts;
  /** Accounts of the user that got a key of the banks because they had its name. */
  readonly accountsMatchedByName: number;
  /** The balances of the banks that this import wrote, and those that a newer word kept out. */
  readonly bankBalances: AccountCounts['balances'];
  /** Marked records found again at another address. */
  readonly marksMoved: number;
  /** The ids, from before the load, of the marked records that were not found again. */
  readonly lostMarks: readonly number[];
  /** Bills paid in the app that the sheet now calls paid: the record id before and after the load. */
  readonly billsPaidInSheet: readonly { readonly was: number; readonly is: number }[];
  /** The records added in the app that the sheet may now hold as well. */
  readonly doubled: readonly Double[];
  /** Texts that got their Ukrainian text from a known wording with other numbers. */
  readonly textsTranslated: number;
  readonly textsUntranslated: number;
}

interface PaidBill {
  extract_id: string;
  paid_on: string;
  storage_id: number | null;
}

interface PaidFromSaving {
  extract_id: string;
  saving_id: number;
}

interface Classification {
  extract_id: string;
  category: string | null;
  labels: string[];
  counted: boolean;
  came_back: boolean;
  classified_at: string;
}

interface Period {
  readonly start: string;
  readonly end: string;
}

export type ImportResult =
  | { readonly kind: 'no-user' }
  | { readonly kind: 'claimed' }
  | { readonly kind: 'loaded'; readonly counts: ImportCounts }
  | { readonly kind: 'refused'; readonly counts: ImportCounts };

export function minorUnits(
  exponents: ReadonlyMap<string, number>,
  where: string,
  amount: string,
  currency: string,
): number {
  const exponent = exponents.get(currency);
  if (exponent === undefined) {
    throw new ExtractionError(`${where}: currency not in the currencies table`);
  }
  try {
    return toMinor(amount, exponent);
  } catch (error) {
    if (error instanceof RangeError) {
      throw new ExtractionError(`${where}: bad amount`, { cause: error });
    }
    throw error;
  }
}

/** Whether the sheet counts a record in its totals: the savings checkbox, read as a tag. */
export function countedInSheet(record: ExtractedRecord): boolean {
  return !record.tags.some((tag) => foldName(tag) === 'not_counted');
}

function required<K, V>(map: ReadonlyMap<K, V>, key: K, what: string): V {
  const value = map.get(key);
  if (value === undefined) throw new Error(`import lost track of ${what}`);
  return value;
}

/** The period most of a file's records share; the earliest one on a tie. */
function periodsByFile(records: readonly ExtractedRecord[]): Map<string, Period> {
  const counts = new Map<string, Map<string, { period: Period; count: number }>>();
  for (const record of records) {
    const byPeriod = counts.get(record.source.file) ?? new Map();
    const key = `${record.periodStart}/${record.periodEnd}`;
    const seen = byPeriod.get(key) ?? {
      period: { start: record.periodStart, end: record.periodEnd },
      count: 0,
    };
    seen.count += 1;
    byPeriod.set(key, seen);
    counts.set(record.source.file, byPeriod);
  }
  const periods = new Map<string, Period>();
  for (const [file, byPeriod] of counts) {
    const [best] = [...byPeriod.values()].sort(
      (a, b) => b.count - a.count || (a.period.start < b.period.start ? -1 : 1),
    );
    if (best) periods.set(file, best.period);
  }
  return periods;
}

/** A tag has one spelling, so an older import's `personal` would also name the label `Personal`. */
async function respellCategoryMarks(
  client: pg.PoolClient,
  userId: number,
  records: readonly ExtractedRecord[],
): Promise<void> {
  const sheetNames: ReadonlySet<string> = new Set(SHEET_CATEGORIES);
  const labels = new Map(
    records
      .flatMap((r) => r.tags)
      .filter((tag) => !sheetNames.has(tag))
      .map((tag) => [foldName(tag), tag]),
  );
  await client.query(
    `UPDATE tags AS t SET name = n.name FROM unnest($2::text[]) AS n (name)
      WHERE t.user_id = $1 AND t.name = ANY($3::text[]) AND lower(t.name) = lower(n.name)`,
    [userId, [...labels.values()], SHEET_CATEGORIES],
  );
}

async function keepClassifications(
  client: pg.PoolClient,
  userId: number,
  classified: readonly Classification[],
  recordIdOf: (extractId: string) => number,
): Promise<void> {
  if (classified.length === 0) return;
  const recordIds = classified.map((c) => recordIdOf(c.extract_id));
  const categoryIds = await ensureCategories(
    client,
    userId,
    classified.flatMap((c) => (c.category === null ? [] : [c.category])),
  );
  await client.query(
    `UPDATE records AS r
        SET category_id = k.category_id, user_classified_at = k.classified_at, counted = k.counted,
            came_back = k.came_back
       FROM unnest($2::bigint[], $3::bigint[], $4::timestamptz[], $5::boolean[], $6::boolean[])
              AS k (record_id, category_id, classified_at, counted, came_back)
      WHERE r.id = k.record_id AND r.user_id = $1`,
    [
      userId,
      recordIds,
      classified.map((c) =>
        c.category === null ? null : required(categoryIds, foldName(c.category), 'a category'),
      ),
      classified.map((c) => c.classified_at),
      classified.map((c) => c.counted),
      classified.map((c) => c.came_back),
    ],
  );
  await client.query(
    'DELETE FROM record_tags WHERE user_id = $1 AND record_id = ANY($2::bigint[])',
    [userId, recordIds],
  );
  const labels = classified.flatMap((c, index) =>
    c.labels.map((label) => ({ recordId: recordIds[index], label })),
  );
  const tagIds = await ensureTags(
    client,
    userId,
    labels.map((l) => l.label),
  );
  await client.query(
    `INSERT INTO record_tags (user_id, record_id, tag_id)
     SELECT $1, * FROM unnest($2::bigint[], $3::bigint[])
     ON CONFLICT DO NOTHING`,
    [
      userId,
      labels.map((l) => l.recordId),
      labels.map((l) => required(tagIds, foldName(l.label), 'a tag')),
    ],
  );
}

/** Puts a payment back only while the sheet still plans the bill; a sheet that says spent wins. */
async function keepPayments(
  client: pg.PoolClient,
  userId: number,
  paid: readonly PaidBill[],
  recordIdOf: (extractId: string) => number,
): Promise<number> {
  if (paid.length === 0) return 0;
  const { rowCount } = await client.query(
    `UPDATE records AS r
        SET direction = 'spend', paid_on = k.paid_on, storage_id = k.storage_id
       FROM unnest($2::bigint[], $3::date[], $4::bigint[]) AS k (record_id, paid_on, storage_id)
      WHERE r.id = k.record_id AND r.user_id = $1 AND r.direction = 'planned'`,
    [
      userId,
      paid.map((p) => recordIdOf(p.extract_id)),
      paid.map((p) => p.paid_on),
      paid.map((p) => p.storage_id),
    ],
  );
  return rowCount ?? 0;
}

/** Outlives the payment: a sheet that says spent does not know which saving paid. */
async function keepSavings(
  client: pg.PoolClient,
  userId: number,
  fromSaving: readonly PaidFromSaving[],
  recordIdOf: (extractId: string) => number,
): Promise<void> {
  if (fromSaving.length === 0) return;
  await client.query(
    `UPDATE records AS r
        SET saving_id = k.saving_id
       FROM unnest($2::bigint[], $3::bigint[]) AS k (record_id, saving_id)
      WHERE r.id = k.record_id AND r.user_id = $1 AND r.direction = 'spend'
        AND r.saving_id IS NULL AND r.storage_id IS NULL`,
    [userId, fromSaving.map((s) => recordIdOf(s.extract_id)), fromSaving.map((s) => s.saving_id)],
  );
}

async function loadTotals(
  client: pg.PoolClient,
  userId: number,
  extraction: Extraction,
): Promise<number> {
  const totals = extraction.totals;
  await client.query('DELETE FROM sheet_totals WHERE user_id = $1', [userId]);
  await client.query(
    `INSERT INTO sheet_totals (user_id, file, sheet, cell, status, cached, expected, difference, left_out, reason)
     SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[],
                              $8::text[], $9::int[], $10::text[])`,
    [
      userId,
      totals.map((t) => t.file),
      totals.map((t) => t.sheet),
      totals.map((t) => t.cell),
      totals.map((t) => t.status),
      totals.map((t) => t.cached),
      totals.map((t) => t.expected),
      totals.map((t) => t.difference),
      totals.map((t) => t.leftOut),
      totals.map((t) => t.reason),
    ],
  );
  return totals.filter((t) => t.status === 'fail').length;
}

/** Gives each stored cell its new address and removes those that lost theirs; answers how many were settled. */
async function followCells(
  client: pg.ClientBase,
  userId: number,
  cells: Extraction['skipped'],
): Promise<number> {
  const { rows: stored } = await client.query<StoredCell>(
    `SELECT u.id, u.file, u.sheet, u.cell_range AS range, u.seen,
            u.dismissed_at IS NOT NULL
              OR EXISTS (SELECT 1 FROM records AS r WHERE r.unsettled_cell_id = u.id) AS settled
       FROM unsettled_cells AS u WHERE u.user_id = $1`,
    [userId],
  );
  const { moved, displaced } = placeCells(stored, cells);
  await client.query('DELETE FROM unsettled_cells WHERE user_id = $1 AND id = ANY($2::bigint[])', [
    userId,
    displaced,
  ]);
  const ids = [...moved.keys()];
  // Two steps, because a cell can move to the address that the next one is about to leave.
  await client.query(
    `UPDATE unsettled_cells SET cell_range = 'moving ' || id WHERE user_id = $1 AND id = ANY($2::bigint[])`,
    [userId, ids],
  );
  await client.query(
    `UPDATE unsettled_cells AS u SET cell_range = m.cell_range
       FROM unnest($2::bigint[], $3::text[]) AS m (id, cell_range)
      WHERE u.user_id = $1 AND u.id = m.id`,
    [userId, ids, [...moved.values()]],
  );
  const lost = new Set(displaced);
  return stored.filter((cell) => cell.settled && lost.has(cell.id)).length;
}

/** Upserts the skipped cells so a dismissal or a record made from one survives a re-import. */
async function loadCells(
  client: pg.PoolClient,
  userId: number,
  extraction: Extraction,
): Promise<Pick<ImportCounts, 'cellsToSettle' | 'settledCellsGone' | 'settledCellsReopened'>> {
  const cells = extraction.skipped;
  const settledCellsReopened = await followCells(client, userId, cells);
  const periods = periodsByFile(extraction.records);
  const files = cells.map((c) => c.file);
  const sheets = cells.map((c) => c.sheet);
  const ranges = cells.map((c) => c.range);
  await client.query(
    `INSERT INTO unsettled_cells (user_id, file, sheet, cell_range, seen, question, period_start, period_end)
     SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::date[], $8::date[])
     ON CONFLICT (user_id, file, sheet, cell_range) DO UPDATE
       SET seen = EXCLUDED.seen, question = EXCLUDED.question, period_start = EXCLUDED.period_start,
           period_end = EXCLUDED.period_end, updated_at = now()`,
    [
      userId,
      files,
      sheets,
      ranges,
      cells.map((c) => c.seen),
      cells.map((c) => c.question),
      cells.map((c) => periods.get(c.file)?.start ?? null),
      cells.map((c) => periods.get(c.file)?.end ?? null),
    ],
  );
  const gone = `NOT EXISTS (SELECT 1 FROM unnest($2::text[], $3::text[], $4::text[]) AS k (file, sheet, cell_range)
                    WHERE (k.file, k.sheet, k.cell_range) = (u.file, u.sheet, u.cell_range))`;
  const open = `u.dismissed_at IS NULL AND NOT EXISTS (SELECT 1 FROM records AS r WHERE r.unsettled_cell_id = u.id)`;
  await client.query(
    `DELETE FROM unsettled_cells AS u WHERE u.user_id = $1 AND ${open} AND ${gone}`,
    [userId, files, sheets, ranges],
  );
  const { rows } = await client.query<{ open: number; settled_gone: number }>(
    `SELECT count(*) FILTER (WHERE ${open})::INT AS open,
            count(*) FILTER (WHERE ${gone})::INT AS settled_gone
       FROM unsettled_cells AS u WHERE u.user_id = $1`,
    [userId, files, sheets, ranges],
  );
  return {
    cellsToSettle: rows[0]?.open ?? 0,
    settledCellsGone: rows[0]?.settled_gone ?? 0,
    settledCellsReopened,
  };
}

function sheetRecordsOf(
  records: readonly ExtractedRecord[],
  amountsMinor: readonly number[],
): SheetRecord[] {
  const amounts = new Map(amountsMinor.entries());
  return records.map((record, index) => ({
    extractId: record.id,
    file: record.source.file,
    sheet: record.source.sheet,
    range: record.source.range,
    day: record.date,
    periodStart: record.periodStart,
    periodEnd: record.periodEnd,
    amountMinor: required(amounts, index, 'an amount'),
    currency: record.currency,
    text: record.label,
    direction: record.direction,
  }));
}

/** The marks whose record was found again, each with the extract id of that record. */
function atTargets<T extends { readonly extract_id: string }>(
  marks: readonly T[],
  targets: ReadonlyMap<string, string>,
): T[] {
  return marks.flatMap((mark) => {
    const target = targets.get(mark.extract_id);
    return target === undefined ? [] : [{ ...mark, extract_id: target }];
  });
}

export async function loadExtraction(
  client: pg.PoolClient,
  userId: number,
  extraction: Extraction,
): Promise<ImportCounts> {
  const { rows: currencyRows } = await client.query<{ code: string; exponent: number }>(
    'SELECT code, exponent FROM currencies',
  );
  const exponents = new Map(currencyRows.map((row) => [row.code, row.exponent]));
  const recordMinor = extraction.records.map((r) =>
    minorUnits(exponents, `records.jsonl ${r.id}`, r.amount, r.currency),
  );
  const balanceMinor = extraction.balances.map((b) =>
    minorUnits(exponents, `balances.jsonl ${b.id}`, b.amount, b.currency),
  );

  const { rows: classified } = await client.query<Classification>(
    `SELECT sc.extract_id, c.name AS category, r.user_classified_at::TEXT AS classified_at, r.counted, r.came_back,
            ARRAY(SELECT t.name FROM record_tags AS rt JOIN tags AS t ON t.user_id = rt.user_id AND t.id = rt.tag_id
                   WHERE rt.record_id = r.id ORDER BY t.name) AS labels
       FROM records AS r
       JOIN source_cells AS sc ON sc.id = r.source_cell_id
       LEFT JOIN categories AS c ON c.user_id = r.user_id AND c.id = r.category_id
      WHERE r.user_id = $1 AND r.user_classified_at IS NOT NULL`,
    [userId],
  );

  const { rows: paid } = await client.query<PaidBill>(
    `SELECT sc.extract_id, r.paid_on, r.storage_id
       FROM records AS r
       JOIN source_cells AS sc ON sc.id = r.source_cell_id
      WHERE r.user_id = $1 AND r.paid_on IS NOT NULL`,
    [userId],
  );

  const { rows: fromSaving } = await client.query<PaidFromSaving>(
    `SELECT sc.extract_id, r.saving_id
       FROM records AS r
       JOIN source_cells AS sc ON sc.id = r.source_cell_id
      WHERE r.user_id = $1 AND r.saving_id IS NOT NULL`,
    [userId],
  );

  const chosenAccounts = await readChosenAccounts(client, userId);

  const { rows: categoryMarks } = await client.query<{ id: number }>(
    `SELECT DISTINCT t.id FROM tags AS t
       JOIN record_tags AS rt ON rt.user_id = t.user_id AND rt.tag_id = t.id
       JOIN records AS r ON r.id = rt.record_id AND r.source_cell_id IS NOT NULL
      WHERE t.user_id = $1 AND t.name = ANY($2::text[])`,
    [userId, SHEET_CATEGORIES],
  );

  const last = await readLastImport(client, userId);
  const sheetRecords = sheetRecordsOf(extraction.records, recordMinor);
  const placed = placeMarks(last.marked, last.records, sheetRecords);
  const fresh = freshRecords(last.records, sheetRecords);
  const doubled = [
    ...findDoubles(last.added, last.unread, extraction.skipped, fresh),
    ...findBankDoubles(last.fromBank, fresh),
  ];
  // Imported rows are the ones linked to a source cell; records typed in the app have none.
  await client.query('DELETE FROM records WHERE user_id = $1 AND source_cell_id IS NOT NULL', [
    userId,
  ]);
  await client.query('DELETE FROM balances WHERE user_id = $1 AND source_cell_id IS NOT NULL', [
    userId,
  ]);
  await client.query(
    `DELETE FROM source_cells c
     WHERE NOT EXISTS (SELECT 1 FROM records r WHERE r.source_cell_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM balances b WHERE b.source_cell_id = c.id)`,
  );
  await client.query(
    `DELETE FROM source_files f
     WHERE NOT EXISTS (SELECT 1 FROM source_cells c WHERE c.source_file_id = f.id)`,
  );

  const { rows: fileRows } = await client.query<{ id: number; path: string }>(
    `INSERT INTO source_files (path, sha256, layout_group)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[])
     ON CONFLICT (path) DO UPDATE
       SET sha256 = EXCLUDED.sha256, layout_group = EXCLUDED.layout_group, updated_at = now()
     RETURNING id, path`,
    [
      extraction.files.map((f) => f.path),
      extraction.files.map((f) => f.sha256),
      extraction.files.map((f) => f.layoutGroup),
    ],
  );
  const fileIds = new Map(fileRows.map((row) => [row.path, row.id]));

  const cells = [
    ...extraction.records.map((r) => ({ id: r.id, source: r.source, kind: 'record' })),
    ...extraction.balances.map((b) => ({ id: b.id, source: b.source, kind: 'balance' })),
  ];
  const { rows: cellRows } = await client.query<{ id: number; extract_id: string }>(
    `INSERT INTO source_cells (source_file_id, sheet, cell_range, item, extract_id, kind)
     SELECT * FROM unnest($1::bigint[], $2::text[], $3::text[], $4::int[], $5::text[], $6::text[])
     RETURNING id, extract_id`,
    [
      cells.map((c) => required(fileIds, c.source.file, 'a source file')),
      cells.map((c) => c.source.sheet),
      cells.map((c) => c.source.range),
      cells.map((c) => c.source.item),
      cells.map((c) => c.id),
      cells.map((c) => c.kind),
    ],
  );
  const cellIds = new Map(cellRows.map((row) => [row.extract_id, row.id]));

  const categoryIds = await ensureCategories(
    client,
    userId,
    extraction.records.map((r) => r.category),
  );
  await respellCategoryMarks(client, userId, extraction.records);
  const tagIds = await ensureTags(
    client,
    userId,
    extraction.records.flatMap((r) => r.tags),
  );

  const records = extraction.records;
  const { rows: recordRows } = await client.query<{ id: number; source_cell_id: number }>(
    `INSERT INTO records (user_id, source_cell_id, occurred_on, period_start, period_end,
                          amount_minor, currency, direction, label, category_id, counted, saving_id)
     SELECT $1, s.*, CASE WHEN s.direction = 'spend' AND c.kind = 'savings' THEN c.id END
       FROM unnest($2::bigint[], $3::date[], $4::date[], $5::date[], $6::bigint[], $7::text[],
                   $8::text[], $9::text[], $10::bigint[], $11::boolean[])
              AS s (source_cell_id, occurred_on, period_start, period_end, amount_minor, currency,
                    direction, label, category_id, counted)
       JOIN categories AS c ON c.user_id = $1 AND c.id = s.category_id
     RETURNING id, source_cell_id`,
    [
      userId,
      records.map((r) => required(cellIds, r.id, 'a record cell')),
      records.map((r) => r.date),
      records.map((r) => r.periodStart),
      records.map((r) => r.periodEnd),
      recordMinor,
      records.map((r) => r.currency),
      records.map((r) => r.direction),
      records.map((r) => r.label),
      records.map((r) => required(categoryIds, foldName(r.category), 'a category')),
      records.map(countedInSheet),
    ],
  );
  const recordIdByCell = new Map(recordRows.map((row) => [row.source_cell_id, row.id]));
  const recordIdOf = (extractId: string): number =>
    required(recordIdByCell, required(cellIds, extractId, 'a record cell'), 'a record');

  const recordTags = records.flatMap((r) =>
    [...new Set(r.tags.map(foldName))].map((tag) => ({
      recordId: recordIdOf(r.id),
      tagId: required(tagIds, tag, 'a tag'),
    })),
  );
  await client.query(
    `INSERT INTO record_tags (user_id, record_id, tag_id)
     SELECT $1, * FROM unnest($2::bigint[], $3::bigint[])`,
    [userId, recordTags.map((t) => t.recordId), recordTags.map((t) => t.tagId)],
  );

  const kept = atTargets(classified, placed.targets);
  await keepClassifications(client, userId, kept, recordIdOf);
  await client.query(
    `DELETE FROM tags AS t
      WHERE t.user_id = $1 AND t.id = ANY($2::bigint[]) AND t.name = ANY($3::text[])
        AND NOT EXISTS (SELECT 1 FROM record_tags AS rt WHERE rt.tag_id = t.id)`,
    [userId, categoryMarks.map((mark) => mark.id), SHEET_CATEGORIES],
  );
  const paidAgain = atTargets(paid, placed.targets);
  const paidBillsKept = await keepPayments(client, userId, paidAgain, recordIdOf);
  await keepSavings(client, userId, atTargets(fromSaving, placed.targets), recordIdOf);
  const chosenAgain = atTargets(chosenAccounts, placed.targets);
  await keepChosenAccounts(client, userId, chosenAgain, recordIdOf);
  const accounts = extraction.paidFrom
    ? await namePaidFrom(client, userId, extraction.paidFrom, recordIdOf)
    : { matchedByName: 0, balances: { set: 0, kept: 0 } };

  const flags = extraction.flags;
  const flagged = await client.query(
    `INSERT INTO record_flags (user_id, record_id, flag)
     SELECT $1, * FROM unnest($2::bigint[], $3::text[])
     ON CONFLICT (record_id, flag) DO NOTHING`,
    [userId, flags.map((f) => recordIdOf(f.recordId)), flags.map((f) => f.flag)],
  );

  const balances = extraction.balances;
  const balanced = await client.query(
    `INSERT INTO balances (user_id, source_cell_id, period_start, period_end, kind, label,
                           amount_minor, currency)
     SELECT $1, * FROM unnest($2::bigint[], $3::date[], $4::date[], $5::text[], $6::text[],
                              $7::bigint[], $8::text[])`,
    [
      userId,
      balances.map((b) => required(cellIds, b.id, 'a balance cell')),
      balances.map((b) => b.periodStart),
      balances.map((b) => b.periodEnd),
      balances.map((b) => b.kind),
      balances.map((b) => b.label),
      balanceMinor,
      balances.map((b) => b.currency),
    ],
  );

  const totalsFailing = await loadTotals(client, userId, extraction);
  const directions = new Map(extraction.records.map((r) => [r.id, r.direction]));
  const paidIds = new Set(paid.map((bill) => bill.extract_id));
  const billsPaidInSheet = last.marked.flatMap((mark) => {
    const target = placed.targets.get(mark.extractId);
    if (!paidIds.has(mark.extractId) || target === undefined) return [];
    return directions.get(target) === 'planned'
      ? []
      : [{ was: mark.recordId, is: recordIdOf(target) }];
  });
  const cellCounts = await loadCells(client, userId, extraction);
  await reperiodAppRecords(client, userId);
  const texts = await translateKnownWordings(client, userId);

  return {
    records: recordRows.length,
    balances: balanced.rowCount ?? 0,
    flags: flagged.rowCount ?? 0,
    categories: categoryIds.size,
    tags: tagIds.size,
    ...cellCounts,
    totalsFailing,
    classificationsKept: kept.length,
    classificationsLost: classified.length - kept.length,
    paidBillsKept,
    paidFrom: await countPaidFrom(client, userId),
    accountsMatchedByName: accounts.matchedByName,
    bankBalances: accounts.balances,
    marksMoved: placed.moved,
    lostMarks: placed.lost,
    billsPaidInSheet,
    doubled,
    textsTranslated: texts.translated,
    textsUntranslated: texts.untranslated,
  };
}

async function claimedByAnotherUser(
  client: pg.PoolClient,
  userId: number,
  extraction: Extraction,
): Promise<boolean> {
  const extractIds = [...extraction.records, ...extraction.balances].map((item) => item.id);
  const { rows } = await client.query(
    `SELECT 1 FROM source_cells c
     WHERE c.extract_id = ANY($2::text[])
       AND (EXISTS (SELECT 1 FROM records r WHERE r.source_cell_id = c.id AND r.user_id <> $1)
         OR EXISTS (SELECT 1 FROM balances b WHERE b.source_cell_id = c.id AND b.user_id <> $1))
     LIMIT 1`,
    [userId, extractIds],
  );
  return rows.length > 0;
}

export async function importSheets(
  pool: pg.Pool,
  username: string,
  extraction: Extraction,
  options: {
    readonly dryRun: boolean;
    /** Looks at the loaded rows on the import's own transaction; false undoes the load. */
    readonly review?: (
      client: pg.PoolClient,
      userId: number,
      counts: ImportCounts,
    ) => Promise<boolean>;
  },
): Promise<ImportResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // The row lock makes two imports for one user run one after the other.
    const { rows } = await client.query<{ id: number }>(
      'SELECT id FROM users WHERE username = $1 FOR UPDATE',
      [username],
    );
    const userId = rows[0]?.id;
    let result: ImportResult;
    if (userId === undefined) {
      result = { kind: 'no-user' };
    } else if (await claimedByAnotherUser(client, userId, extraction)) {
      result = { kind: 'claimed' };
    } else {
      const counts = await loadExtraction(client, userId, extraction);
      const accepted = (await options.review?.(client, userId, counts)) ?? true;
      result = accepted ? { kind: 'loaded', counts } : { kind: 'refused', counts };
    }
    // A dry run goes through every statement and constraint, then keeps nothing.
    await client.query(result.kind === 'loaded' && !options.dryRun ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}
