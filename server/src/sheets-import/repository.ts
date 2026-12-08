import type pg from 'pg';
import { reperiodAppRecords } from '../periods/repository.ts';
import { ExtractionError, toMinor, type ExtractedRecord, type Extraction } from './extraction.ts';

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
}

interface Classification {
  extract_id: string;
  category: string | null;
  labels: string[];
  classified_at: Date;
}

interface Period {
  readonly start: string;
  readonly end: string;
}

export type ImportResult =
  | { readonly kind: 'no-user' }
  | { readonly kind: 'claimed' }
  | { readonly kind: 'loaded'; readonly counts: ImportCounts };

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

function idsByName(rows: readonly { id: number; name: string }[]): Map<string, number> {
  return new Map(rows.map((row) => [row.name, row.id]));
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

async function keepClassifications(
  client: pg.PoolClient,
  userId: number,
  classified: readonly Classification[],
  recordIdOf: (extractId: string) => number,
): Promise<void> {
  if (classified.length === 0) return;
  const recordIds = classified.map((c) => recordIdOf(c.extract_id));
  await client.query(
    `INSERT INTO categories (user_id, name) SELECT $1, unnest($2::text[])
     ON CONFLICT (user_id, name) DO NOTHING`,
    [userId, [...new Set(classified.flatMap((c) => (c.category === null ? [] : [c.category])))]],
  );
  await client.query(
    `UPDATE records AS r
        SET category_id = (SELECT c.id FROM categories AS c WHERE c.user_id = $1 AND c.name = k.category),
            user_classified_at = k.classified_at
       FROM unnest($2::bigint[], $3::text[], $4::timestamptz[]) AS k (record_id, category, classified_at)
      WHERE r.id = k.record_id AND r.user_id = $1`,
    [userId, recordIds, classified.map((c) => c.category), classified.map((c) => c.classified_at)],
  );
  await client.query(
    'DELETE FROM record_tags WHERE user_id = $1 AND record_id = ANY($2::bigint[])',
    [userId, recordIds],
  );
  const labels = classified.flatMap((c, index) =>
    c.labels.map((label) => ({ recordId: recordIds[index], label })),
  );
  await client.query(
    `INSERT INTO tags (user_id, name) SELECT $1, unnest($2::text[])
     ON CONFLICT (user_id, name) DO NOTHING`,
    [userId, [...new Set(labels.map((l) => l.label))]],
  );
  await client.query(
    `INSERT INTO record_tags (user_id, record_id, tag_id)
     SELECT $1, k.record_id, t.id
       FROM unnest($2::bigint[], $3::text[]) AS k (record_id, label)
       JOIN tags AS t ON t.user_id = $1 AND t.name = k.label
     ON CONFLICT DO NOTHING`,
    [userId, labels.map((l) => l.recordId), labels.map((l) => l.label)],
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

/** Upserts the skipped cells so a dismissal or a record made from one survives a re-import. */
async function loadCells(
  client: pg.PoolClient,
  userId: number,
  extraction: Extraction,
): Promise<{ readonly cellsToSettle: number; readonly settledCellsGone: number }> {
  const cells = extraction.skipped;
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
  return { cellsToSettle: rows[0]?.open ?? 0, settledCellsGone: rows[0]?.settled_gone ?? 0 };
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
    `SELECT sc.extract_id, c.name AS category, r.user_classified_at AS classified_at,
            ARRAY(SELECT t.name FROM record_tags AS rt JOIN tags AS t ON t.user_id = rt.user_id AND t.id = rt.tag_id
                   WHERE rt.record_id = r.id ORDER BY t.name) AS labels
       FROM records AS r
       JOIN source_cells AS sc ON sc.id = r.source_cell_id
       LEFT JOIN categories AS c ON c.user_id = r.user_id AND c.id = r.category_id
      WHERE r.user_id = $1 AND r.user_classified_at IS NOT NULL`,
    [userId],
  );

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

  const categoryNames = [...new Set(extraction.records.map((r) => r.category))];
  await client.query(
    `INSERT INTO categories (user_id, name) SELECT $1, unnest($2::text[])
     ON CONFLICT (user_id, name) DO NOTHING`,
    [userId, categoryNames],
  );
  const { rows: categoryRows } = await client.query<{ id: number; name: string }>(
    'SELECT id, name FROM categories WHERE user_id = $1 AND name = ANY($2::text[])',
    [userId, categoryNames],
  );
  const categoryIds = idsByName(categoryRows);

  const tagNames = [...new Set(extraction.records.flatMap((r) => r.tags))];
  await client.query(
    `INSERT INTO tags (user_id, name) SELECT $1, unnest($2::text[])
     ON CONFLICT (user_id, name) DO NOTHING`,
    [userId, tagNames],
  );
  const { rows: tagRows } = await client.query<{ id: number; name: string }>(
    'SELECT id, name FROM tags WHERE user_id = $1 AND name = ANY($2::text[])',
    [userId, tagNames],
  );
  const tagIds = idsByName(tagRows);

  const records = extraction.records;
  const { rows: recordRows } = await client.query<{ id: number; source_cell_id: number }>(
    `INSERT INTO records (user_id, source_cell_id, occurred_on, period_start, period_end,
                          amount_minor, currency, direction, label, category_id)
     SELECT $1, * FROM unnest($2::bigint[], $3::date[], $4::date[], $5::date[],
                              $6::bigint[], $7::text[], $8::text[], $9::text[], $10::bigint[])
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
      records.map((r) => required(categoryIds, r.category, 'a category')),
    ],
  );
  const recordIdByCell = new Map(recordRows.map((row) => [row.source_cell_id, row.id]));
  const recordIdOf = (extractId: string): number =>
    required(recordIdByCell, required(cellIds, extractId, 'a record cell'), 'a record');

  const recordTags = records.flatMap((r) =>
    [...new Set(r.tags)].map((tag) => ({
      recordId: recordIdOf(r.id),
      tagId: required(tagIds, tag, 'a tag'),
    })),
  );
  await client.query(
    `INSERT INTO record_tags (user_id, record_id, tag_id)
     SELECT $1, * FROM unnest($2::bigint[], $3::bigint[])`,
    [userId, recordTags.map((t) => t.recordId), recordTags.map((t) => t.tagId)],
  );

  const kept = classified.filter((c) => cellIds.has(c.extract_id));
  await keepClassifications(client, userId, kept, recordIdOf);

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
  const cellCounts = await loadCells(client, userId, extraction);
  await reperiodAppRecords(client, userId);

  return {
    records: recordRows.length,
    balances: balanced.rowCount ?? 0,
    flags: flagged.rowCount ?? 0,
    categories: categoryNames.length,
    tags: tagNames.length,
    ...cellCounts,
    totalsFailing,
    classificationsKept: kept.length,
    classificationsLost: classified.length - kept.length,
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
  options: { readonly dryRun: boolean },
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
      result = { kind: 'loaded', counts: await loadExtraction(client, userId, extraction) };
    }
    // A dry run goes through every statement and constraint, then keeps nothing.
    await client.query(result.kind === 'loaded' && !options.dryRun ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
