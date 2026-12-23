import type pg from 'pg';
import { inTransaction } from '../db/transaction.ts';
import { foldName } from '../names/names.ts';
import { shownText } from '../translations/shown-text.ts';
import {
  type CategoryKindOrNone,
  type CategoryKind,
  compareCategories,
  FLAG_TAGS,
  SHEET_CATEGORIES,
} from './category-kinds.ts';

export interface PeriodRange {
  readonly start: string;
  readonly end: string;
}

export interface PeriodSummary extends PeriodRange {
  readonly records: number;
}

export interface PeriodList {
  readonly periods: readonly PeriodSummary[];
  readonly current: PeriodRange;
}

export interface CategoryTotal {
  readonly currency: string;
  readonly income: number;
  readonly spend: number;
  readonly transfer: number;
  readonly carryOver: number;
  readonly planned: number;
}

export interface PeriodCategory {
  readonly name: string | null;
  readonly kind: CategoryKindOrNone;
  readonly records: number;
  readonly totals: readonly CategoryTotal[];
}

export interface Balance {
  readonly kind: string;
  readonly name: string | null;
  readonly amountMinor: number;
  readonly currency: string;
}

export interface Category {
  readonly name: string;
  readonly kind: CategoryKind;
  /** Null while the user picked none. */
  readonly icon: string | null;
  /** The Ukrainian text of the name; null while it has none. */
  readonly nameUk: string | null;
}

export interface Label {
  readonly name: string;
  readonly nameUk: string | null;
}

export interface Names {
  readonly categories: readonly Category[];
  readonly labels: readonly Label[];
}

export interface StartDayChange {
  readonly periodStartDay: number;
  readonly recordsMoved: number;
}

export async function listPeriods(
  pool: pg.Pool,
  userId: number,
  today: string,
): Promise<PeriodList> {
  const periods = await pool.query<{ start: string; end: string; records: number }>(
    `SELECT period_start AS start, max(period_end) AS end, sum(counted)::INT AS records
       FROM (SELECT period_start, period_end, 1 AS counted FROM records WHERE user_id = $1
             UNION ALL
             SELECT period_start, period_end, 0 FROM balances WHERE user_id = $1) AS seen
      GROUP BY period_start
      ORDER BY period_start DESC`,
    [userId],
  );
  const current = await pool.query<PeriodRange>(
    'SELECT period_start AS start, period_end AS end FROM period_for($1, $2::date)',
    [userId, today],
  );
  const range = current.rows[0];
  if (!range) throw new Error('period_for returned no period');
  return { periods: periods.rows, current: range };
}

interface CategoryTotalRow {
  name: string | null;
  kind: CategoryKind | null;
  currency: string;
  records: number;
  income: number;
  spend: number;
  transfer: number;
  carry_over: number;
  planned: number;
}

export async function periodCategories(
  pool: pg.Pool,
  userId: number,
  start: string,
): Promise<PeriodCategory[]> {
  const { rows } = await pool.query<CategoryTotalRow>(
    `SELECT c.name, c.kind, r.currency, count(*)::INT AS records,
            COALESCE(sum(r.amount_minor) FILTER (WHERE r.counted AND r.direction = 'income'), 0)::BIGINT AS income,
            COALESCE(sum(r.amount_minor) FILTER (WHERE r.counted AND r.direction = 'spend'), 0)::BIGINT AS spend,
            COALESCE(sum(r.amount_minor) FILTER (WHERE r.counted AND r.direction = 'transfer'), 0)::BIGINT AS transfer,
            COALESCE(sum(r.amount_minor) FILTER (WHERE r.counted AND r.direction = 'carry_over'), 0)::BIGINT AS carry_over,
            COALESCE(sum(r.amount_minor) FILTER (WHERE r.counted AND r.direction = 'planned'), 0)::BIGINT AS planned
       FROM records AS r
       LEFT JOIN categories AS c ON c.user_id = r.user_id AND c.id = r.category_id
      WHERE r.user_id = $1 AND r.period_start = $2::date
      GROUP BY c.name, c.kind, r.currency
      ORDER BY r.currency`,
    [userId, start],
  );
  const categories = new Map<
    string | null,
    { name: string | null; kind: CategoryKindOrNone; records: number; totals: CategoryTotal[] }
  >();
  for (const row of rows) {
    const category = categories.get(row.name) ?? {
      name: row.name,
      kind: row.kind ?? 'none',
      records: 0,
      totals: [],
    };
    category.records += row.records;
    category.totals.push({
      currency: row.currency,
      income: row.income,
      spend: row.spend,
      transfer: row.transfer,
      carryOver: row.carry_over,
      planned: row.planned,
    });
    categories.set(row.name, category);
  }
  return [...categories.values()].sort(compareCategories);
}

export async function periodBalances(
  pool: pg.Pool,
  userId: number,
  start: string,
): Promise<Balance[]> {
  const { rows } = await pool.query<Balance>(
    `SELECT kind, ${shownText('balances')} AS name, amount_minor AS "amountMinor", currency
       FROM balances
      WHERE user_id = $1 AND period_start = $2::date
      ORDER BY kind, label, id`,
    [userId, start],
  );
  return rows;
}

export async function listNames(pool: pg.Pool, userId: number): Promise<Names> {
  const stored = await pool.query<Category>(
    'SELECT name, kind, icon, name_uk AS "nameUk" FROM categories WHERE user_id = $1',
    [userId],
  );
  const byFold = new Map(stored.rows.map((category) => [foldName(category.name), category]));
  // The list offers every sheet category, also one that is not stored yet.
  for (const name of SHEET_CATEGORIES) {
    const row = byFold.get(name);
    byFold.set(name, {
      name,
      kind: 'sheet',
      icon: row?.icon ?? null,
      nameUk: row?.nameUk ?? null,
    });
  }
  const categories = [...byFold.values()].sort(compareCategories);
  // A category name only ever carried inside its own category is the import's mark, not a label.
  const tags = await pool.query<Label>(
    `SELECT t.name, t.name_uk AS "nameUk" FROM tags AS t
      WHERE t.user_id = $1
        AND NOT lower(t.name) = ANY($2::text[])
        AND NOT (
          t.name = ANY($3::text[])
          AND EXISTS (SELECT 1 FROM record_tags AS rt WHERE rt.user_id = $1 AND rt.tag_id = t.id)
          AND NOT EXISTS (
            SELECT 1 FROM record_tags AS rt
              JOIN records AS r ON r.user_id = rt.user_id AND r.id = rt.record_id
              LEFT JOIN categories AS c ON c.user_id = r.user_id AND c.id = r.category_id
             WHERE rt.user_id = $1 AND rt.tag_id = t.id
               AND lower(coalesce(c.name, '')) <> lower(t.name)))
      ORDER BY t.name`,
    [userId, FLAG_TAGS, SHEET_CATEGORIES],
  );
  return { categories, labels: tags.rows };
}

export async function periodStartDay(pool: pg.Pool, userId: number): Promise<number> {
  const { rows } = await pool.query<{ period_start_day: number }>(
    'SELECT period_start_day FROM users WHERE id = $1',
    [userId],
  );
  const row = rows[0];
  if (!row) throw new Error('the signed-in user is missing');
  return row.period_start_day;
}

/** Re-periods only app records; period_for keeps a record inside the imported period that holds it. */
export async function reperiodAppRecords(client: pg.PoolClient, userId: number): Promise<number> {
  const moved = await client.query(
    `UPDATE records AS r
        SET period_start = p.period_start, period_end = p.period_end,
            updated_at = now(), version = r.version + 1
       FROM records AS dated
      CROSS JOIN LATERAL period_for(dated.user_id, dated.occurred_on) AS p
      WHERE r.id = dated.id
        AND r.user_id = $1
        AND r.source_cell_id IS NULL
        AND r.occurred_on IS NOT NULL
        AND (r.period_start, r.period_end) IS DISTINCT FROM (p.period_start, p.period_end)`,
    [userId],
  );
  return moved.rowCount ?? 0;
}

export async function changeStartDay(
  pool: pg.Pool,
  userId: number,
  day: number,
): Promise<StartDayChange> {
  return inTransaction(pool, async (client) => {
    await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
    await client.query('UPDATE users SET period_start_day = $2, updated_at = now() WHERE id = $1', [
      userId,
      day,
    ]);
    const recordsMoved = await reperiodAppRecords(client, userId);
    return { periodStartDay: day, recordsMoved };
  });
}
