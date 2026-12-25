import { createHash } from 'node:crypto';
import type pg from 'pg';
import { rollback } from '../db/transaction.ts';

/** Part name to a row count or 'count sha256'; it never holds a name, a note or an amount. */
export type Fingerprint = Readonly<Record<string, string>>;

const COUNTED_TABLES = [
  'users',
  'currencies',
  'categories',
  'tags',
  'source_files',
  'source_cells',
  'records',
  'record_tags',
  'record_flags',
  'balances',
  'storages',
  'storage_openings',
  'moves',
  'sheet_totals',
  'unsettled_cells',
  'category_plans',
  'savings_goals',
  'text_translations',
  'user_emails',
] as const;

// An import gives a sheet's rows new ids, so these parts name a row by its cell in the sheet.
const CELL = `coalesce(sc.extract_id, 'app ' || r.id)`;
const FROM_CELLS = 'records AS r LEFT JOIN source_cells AS sc ON sc.id = r.source_cell_id';

// NULL for a record with no mark, as before migration 0018.
const CAME_BACK = `nullif(to_jsonb(r) ->> 'came_back', 'false')`;

// The saving by its name, as the category is; NULL before migration 0021.
const SAVING = `(SELECT s.name FROM categories AS s WHERE s.id::TEXT = to_jsonb(r) ->> 'saving_id')`;

const RECORD_DAY = `coalesce((to_jsonb(r) ->> 'paid_on')::DATE, r.occurred_on)`;

// The day and the source of a start amount; both NULL before migration 0023, as on one with no day.
const OPENING_DAY = `(to_jsonb(o) ->> 'as_of')::DATE`;
const FROM_BANK = `nullif(to_jsonb(o) ->> 'from_bank', 'false')`;

// A column added after migration 0011 is read through to_jsonb, which gives NULL where it does not
// exist yet, so the same command runs before and after an update.
const PARTS: Readonly<Record<string, string>> = {
  records: `
    SELECT r.id, r.user_id, r.occurred_on, r.period_start, r.period_end, r.amount_minor, r.currency,
           r.direction, c.name AS category, r.storage_id, r.move_id, r.label, r.counted,
           r.source_cell_id, extract(EPOCH FROM r.user_classified_at)::TEXT AS classified_at,
           to_jsonb(r) ->> 'paid_on' AS paid_on, to_jsonb(r) ->> 'bank_ref' AS bank_ref,
           ${CAME_BACK} AS came_back, ${SAVING} AS saving,
           to_jsonb(r) ->> 'storage_basis' AS storage_basis
      FROM records AS r LEFT JOIN categories AS c ON c.id = r.category_id
     ORDER BY r.id`,
  'record labels': `
    SELECT rt.record_id, t.name FROM record_tags AS rt JOIN tags AS t ON t.id = rt.tag_id
     ORDER BY rt.record_id, t.id`,
  'record flags': 'SELECT record_id, flag FROM record_flags ORDER BY record_id, flag',
  'records by sheet cell': `
    SELECT ${CELL} AS cell, r.user_id, r.occurred_on, r.period_start, r.period_end, r.amount_minor,
           r.currency, r.direction, c.name AS category, r.storage_id, r.move_id, r.label, r.counted,
           extract(EPOCH FROM r.user_classified_at)::TEXT AS classified_at,
           to_jsonb(r) ->> 'paid_on' AS paid_on, to_jsonb(r) ->> 'bank_ref' AS bank_ref,
           ${CAME_BACK} AS came_back, ${SAVING} AS saving,
           to_jsonb(r) ->> 'storage_basis' AS storage_basis
      FROM ${FROM_CELLS} LEFT JOIN categories AS c ON c.id = r.category_id
     ORDER BY cell`,
  'labels by sheet cell': `
    SELECT ${CELL} AS cell, t.name
      FROM ${FROM_CELLS} JOIN record_tags AS rt ON rt.record_id = r.id JOIN tags AS t ON t.id = rt.tag_id
     ORDER BY cell, t.name`,
  'flags by sheet cell': `
    SELECT ${CELL} AS cell, f.flag FROM ${FROM_CELLS} JOIN record_flags AS f ON f.record_id = r.id
     ORDER BY cell, f.flag`,
  'workbook balances by sheet cell': `
    SELECT coalesce(sc.extract_id, 'app ' || b.id) AS cell, b.user_id, b.period_start, b.period_end,
           b.kind, b.label, b.amount_minor, b.currency
      FROM balances AS b LEFT JOIN source_cells AS sc ON sc.id = b.source_cell_id
     ORDER BY cell`,
  'period totals': `
    SELECT user_id, period_start, currency, direction, counted, sum(amount_minor)::TEXT AS total
      FROM records
     GROUP BY user_id, period_start, currency, direction, counted
     ORDER BY user_id, period_start, currency, direction, counted`,
  accounts: `
    SELECT id, user_id, name, kind, archived_at IS NOT NULL AS archived FROM storages ORDER BY id`,
  // With no upper day, so one database gives the same sums on every day.
  'account balances': `
    SELECT storage_id, currency, sum(amount_minor)::TEXT AS balance
      FROM (SELECT storage_id, currency, amount_minor FROM storage_openings
            UNION ALL
            SELECT r.storage_id, r.currency,
                   CASE WHEN r.direction = 'spend' OR (r.direction = 'transfer' AND r.move_id IS NULL)
                        THEN -r.amount_minor ELSE r.amount_minor END
              FROM records AS r
              LEFT JOIN storage_openings AS o
                ON o.storage_id = r.storage_id AND o.currency = r.currency
             WHERE r.storage_id IS NOT NULL AND to_jsonb(r) ->> 'storage_basis' IS NULL
               AND (${OPENING_DAY} IS NULL OR ${RECORD_DAY} > ${OPENING_DAY}
                    OR (${RECORD_DAY} = ${OPENING_DAY} AND ${FROM_BANK} IS NULL))) AS moved
     GROUP BY storage_id, currency
     ORDER BY storage_id, currency`,
  'start amounts': `
    SELECT storage_id, currency, amount_minor, ${OPENING_DAY}::TEXT AS as_of, ${FROM_BANK} AS from_bank
      FROM storage_openings AS o
     ORDER BY storage_id, currency`,
  'workbook balances': `
    SELECT id, user_id, period_start, period_end, kind, label, amount_minor, currency
      FROM balances ORDER BY id`,
  'workbook checks': `
    SELECT user_id, file, sheet, cell, status, cached, expected, difference, left_out, reason
      FROM sheet_totals ORDER BY user_id, file, sheet, cell, id`,
  'unsettled cells': `
    SELECT id, user_id, file, sheet, cell_range, seen, question, period_start, period_end,
           dismissed_at IS NOT NULL AS dismissed
      FROM unsettled_cells ORDER BY id`,
  'names of categories and labels': `
    SELECT 'category' AS kind, id, user_id, name, to_jsonb(categories) ->> 'icon' AS icon
      FROM categories
    UNION ALL
    SELECT 'label', id, user_id, name, NULL FROM tags
     ORDER BY kind, id`,
  'Ukrainian names': `
    SELECT 'category' AS kind, id, to_jsonb(categories) ->> 'name_uk' AS name_uk FROM categories
    UNION ALL
    SELECT 'label', id, to_jsonb(tags) ->> 'name_uk' FROM tags
     ORDER BY kind, id`,
  'Ukrainian texts': `
    SELECT user_id, original, uk FROM text_translations ORDER BY user_id, original COLLATE "C"`,
  plans: `
    SELECT user_id, category_id, period_month, currency, amount_minor FROM category_plans ORDER BY id`,
  'savings goals': `
    SELECT user_id, category_id, currency, target_minor, due_on FROM savings_goals ORDER BY id`,
  emails: `
    SELECT user_id, email, confirmed_at IS NOT NULL AS confirmed FROM user_emails ORDER BY id`,
  settings: 'SELECT id, name, username, period_start_day FROM users ORDER BY id',
};

/** The parts that read a table added after migration 0011; without the table they have no rows. */
const PART_TABLES: Readonly<Record<string, string>> = {
  'savings goals': 'savings_goals',
  'Ukrainian texts': 'text_translations',
  emails: 'user_emails',
};

export async function fingerprint(pool: pg.Pool): Promise<Fingerprint> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: missing } = await client.query<{ name: string }>(
      'SELECT name FROM unnest($1::text[]) AS name WHERE to_regclass(name) IS NULL',
      [COUNTED_TABLES],
    );
    const absent = new Set(missing.map(({ name }) => name));
    const parts: Record<string, string> = {};
    for (const table of COUNTED_TABLES) {
      if (absent.has(table)) {
        parts[`rows ${table}`] = '0';
        continue;
      }
      const { rows } = await client.query<{ n: number }>(`SELECT count(*) AS n FROM ${table}`);
      parts[`rows ${table}`] = String(rows[0]?.n);
    }
    for (const [name, sql] of Object.entries(PARTS)) {
      const { rows } = absent.has(PART_TABLES[name] ?? '')
        ? { rows: [] }
        : await client.query<unknown[]>({ text: sql, rowMode: 'array' });
      const hash = createHash('sha256');
      for (const row of rows) hash.update(`${JSON.stringify(row)}\n`);
      parts[name] = `${rows.length} ${hash.digest('hex')}`;
    }
    await client.query('COMMIT');
    return parts;
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}

/** The parts that differ, one that only one side has included. */
export function differingParts(before: Fingerprint, after: Fingerprint): string[] {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...names].filter((name) => before[name] !== after[name]);
}
