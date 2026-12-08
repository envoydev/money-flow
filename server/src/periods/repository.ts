import type pg from 'pg';
import { type BlockKind, blockKind, compareBlocks, SHEET_BLOCKS } from './blocks.ts';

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

export interface BlockTotal {
  readonly currency: string;
  readonly income: number;
  readonly spend: number;
  readonly transfer: number;
  readonly carryOver: number;
  readonly planned: number;
}

export interface Block {
  readonly name: string | null;
  readonly kind: BlockKind;
  readonly records: number;
  readonly totals: readonly BlockTotal[];
}

export interface Balance {
  readonly kind: string;
  readonly label: string | null;
  readonly amountMinor: number;
  readonly currency: string;
}

export interface Names {
  readonly blocks: readonly string[];
  readonly labels: readonly string[];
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

interface BlockRow {
  name: string | null;
  currency: string;
  records: number;
  income: number;
  spend: number;
  transfer: number;
  carry_over: number;
  planned: number;
}

export async function periodBlocks(pool: pg.Pool, userId: number, start: string): Promise<Block[]> {
  const { rows } = await pool.query<BlockRow>(
    `SELECT c.name, r.currency, count(*)::INT AS records,
            COALESCE(sum(r.amount_minor) FILTER (WHERE r.direction = 'income'), 0)::BIGINT AS income,
            COALESCE(sum(r.amount_minor) FILTER (WHERE r.direction = 'spend'), 0)::BIGINT AS spend,
            COALESCE(sum(r.amount_minor) FILTER (WHERE r.direction = 'transfer'), 0)::BIGINT AS transfer,
            COALESCE(sum(r.amount_minor) FILTER (WHERE r.direction = 'carry_over'), 0)::BIGINT AS carry_over,
            COALESCE(sum(r.amount_minor) FILTER (WHERE r.direction = 'planned'), 0)::BIGINT AS planned
       FROM records AS r
       LEFT JOIN categories AS c ON c.user_id = r.user_id AND c.id = r.category_id
      WHERE r.user_id = $1 AND r.period_start = $2::date
      GROUP BY c.name, r.currency
      ORDER BY r.currency`,
    [userId, start],
  );
  const blocks = new Map<string | null, { records: number; totals: BlockTotal[] }>();
  for (const row of rows) {
    const block = blocks.get(row.name) ?? { records: 0, totals: [] };
    block.records += row.records;
    block.totals.push({
      currency: row.currency,
      income: row.income,
      spend: row.spend,
      transfer: row.transfer,
      carryOver: row.carry_over,
      planned: row.planned,
    });
    blocks.set(row.name, block);
  }
  return [...blocks.entries()]
    .sort(([a], [b]) => compareBlocks(a, b))
    .map(([name, block]) => ({ name, kind: blockKind(name), ...block }));
}

export async function periodBalances(
  pool: pg.Pool,
  userId: number,
  start: string,
): Promise<Balance[]> {
  const { rows } = await pool.query<Balance>(
    `SELECT kind, label, amount_minor AS "amountMinor", currency
       FROM balances
      WHERE user_id = $1 AND period_start = $2::date
      ORDER BY kind, label, id`,
    [userId, start],
  );
  return rows;
}

export async function listNames(pool: pg.Pool, userId: number): Promise<Names> {
  const categories = await pool.query<{ name: string }>(
    'SELECT name FROM categories WHERE user_id = $1',
    [userId],
  );
  const blocks = [...new Set([...SHEET_BLOCKS, ...categories.rows.map((row) => row.name)])].sort(
    compareBlocks,
  );
  const tags = await pool.query<{ name: string }>(
    'SELECT name FROM tags WHERE user_id = $1 AND NOT (name = ANY($2::text[])) ORDER BY name',
    [userId, blocks],
  );
  return { blocks, labels: tags.rows.map((row) => row.name) };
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
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
    await client.query('UPDATE users SET period_start_day = $2, updated_at = now() WHERE id = $1', [
      userId,
      day,
    ]);
    const recordsMoved = await reperiodAppRecords(client, userId);
    await client.query('COMMIT');
    return { periodStartDay: day, recordsMoved };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
