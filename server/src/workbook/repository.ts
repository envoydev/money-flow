import type pg from 'pg';
import { rollback } from '../db/transaction.ts';

export const CELL_STATUSES = ['open', 'recorded', 'dismissed'] as const;
export type CellStatus = (typeof CELL_STATUSES)[number];

export interface FailingTotal {
  readonly sheet: string;
  readonly cell: string;
  readonly cached: string | null;
  readonly expected: string | null;
  readonly difference: string | null;
  readonly leftOut: number;
  readonly reason: string;
}

export interface FileCheck {
  readonly file: string;
  readonly totals: { readonly pass: number; readonly fail: number; readonly unverifiable: number };
  readonly failing: readonly FailingTotal[];
  readonly openCells: number;
  readonly movedLate: number;
}

export interface PeriodCheck {
  readonly files: readonly FileCheck[];
  readonly changedInApp: number;
}

export interface UnsettledCell {
  readonly id: number;
  readonly file: string;
  readonly sheet: string;
  readonly cell: string;
  readonly seen: string | null;
  readonly question: string;
  readonly periodStart: string | null;
  readonly periodEnd: string | null;
  readonly status: CellStatus;
  readonly recordId: number | null;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

interface FileRow {
  path: string;
  moved_late: number;
  pass: number;
  fail: number;
  unverifiable: number;
  open_cells: number;
  failing: {
    sheet: string;
    cell: string;
    cached: string | null;
    expected: string | null;
    difference: string | null;
    left_out: number;
    reason: string;
  }[];
}

// A file belongs to the period most of its records share; its other records were moved late.
const CHECK_SQL = `
  WITH file_periods AS (
    SELECT f.path, r.period_start, count(*) AS records
      FROM records AS r
      JOIN source_cells AS sc ON sc.id = r.source_cell_id
      JOIN source_files AS f ON f.id = sc.source_file_id
     WHERE r.user_id = $1
     GROUP BY f.path, r.period_start
  ),
  home AS (
    SELECT DISTINCT ON (path) path, period_start, sum(records) OVER (PARTITION BY path) - records AS moved_late
      FROM file_periods
     ORDER BY path, records DESC, period_start
  )
  SELECT h.path, h.moved_late::INT AS moved_late,
         count(t.id) FILTER (WHERE t.status = 'pass')::INT AS pass,
         count(t.id) FILTER (WHERE t.status = 'fail')::INT AS fail,
         count(t.id) FILTER (WHERE t.status = 'unverifiable')::INT AS unverifiable,
         (SELECT count(*)::INT FROM unsettled_cells AS u
           WHERE u.user_id = $1 AND u.file = h.path AND u.dismissed_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM records AS r WHERE r.unsettled_cell_id = u.id)) AS open_cells,
         COALESCE(json_agg(json_build_object('sheet', t.sheet, 'cell', t.cell, 'cached', t.cached,
                    'expected', t.expected, 'difference', t.difference, 'left_out', t.left_out,
                    'reason', t.reason) ORDER BY t.sheet, t.cell) FILTER (WHERE t.status = 'fail'),
                  '[]') AS failing
    FROM home AS h
    LEFT JOIN sheet_totals AS t ON t.user_id = $1 AND t.file = h.path
   WHERE h.period_start = $2::date
   GROUP BY h.path, h.moved_late
   ORDER BY h.path`;

export async function periodCheck(
  pool: pg.Pool,
  userId: number,
  start: string,
): Promise<PeriodCheck> {
  const files = await pool.query<FileRow>(CHECK_SQL, [userId, start]);
  const changed = await pool.query<{ count: number }>(
    `SELECT count(*)::INT AS count FROM records
      WHERE user_id = $1 AND period_start = $2::date
        AND (source_cell_id IS NULL OR user_classified_at IS NOT NULL)`,
    [userId, start],
  );
  return {
    files: files.rows.map((row) => ({
      file: baseName(row.path),
      totals: { pass: row.pass, fail: row.fail, unverifiable: row.unverifiable },
      failing: row.failing.map((t) => ({
        sheet: t.sheet,
        cell: t.cell,
        cached: t.cached,
        expected: t.expected,
        difference: t.difference,
        leftOut: t.left_out,
        reason: t.reason,
      })),
      openCells: row.open_cells,
      movedLate: row.moved_late,
    })),
    changedInApp: changed.rows[0]?.count ?? 0,
  };
}

interface CellRow {
  id: number;
  file: string;
  sheet: string;
  cell_range: string;
  seen: string | null;
  question: string;
  period_start: string | null;
  period_end: string | null;
  status: CellStatus;
  record_id: number | null;
}

const CELL_SQL = `
  SELECT id, file, sheet, cell_range, seen, question, period_start, period_end, record_id, status FROM (
    SELECT u.id, u.file, u.sheet, u.cell_range, u.seen, u.question, u.period_start, u.period_end,
           r.id AS record_id,
           CASE WHEN r.id IS NOT NULL THEN 'recorded'
                WHEN u.dismissed_at IS NOT NULL THEN 'dismissed'
                ELSE 'open' END AS status
      FROM unsettled_cells AS u
      LEFT JOIN records AS r ON r.user_id = u.user_id AND r.unsettled_cell_id = u.id
     WHERE u.user_id = $1
  ) AS cell`;

function toCell(row: CellRow): UnsettledCell {
  return {
    id: row.id,
    file: baseName(row.file),
    sheet: row.sheet,
    cell: row.cell_range,
    seen: row.seen,
    question: row.question,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    status: row.status,
    recordId: row.record_id,
  };
}

export async function listCells(
  pool: pg.Pool,
  userId: number,
  status: CellStatus,
  afterId: number | null,
  limit: number,
): Promise<UnsettledCell[]> {
  const { rows } = await pool.query<CellRow>(
    `${CELL_SQL}
      WHERE status = $2
        AND ($3::bigint IS NULL OR (file, sheet, cell_range, id) >
             (SELECT a.file, a.sheet, a.cell_range, a.id FROM unsettled_cells AS a
               WHERE a.id = $3::bigint AND a.user_id = $1))
      ORDER BY file, sheet, cell_range, id
      LIMIT $4`,
    [userId, status, afterId, limit],
  );
  return rows.map(toCell);
}

export async function findCell(
  pool: pg.Pool | pg.PoolClient,
  userId: number,
  id: number,
): Promise<UnsettledCell | null> {
  const { rows } = await pool.query<CellRow>(`${CELL_SQL} WHERE id = $2`, [userId, id]);
  const row = rows[0];
  return row ? toCell(row) : null;
}

export type DismissResult =
  | { readonly kind: 'changed'; readonly cell: UnsettledCell }
  | { readonly kind: 'missing' }
  | { readonly kind: 'recorded' };

export interface LockedCell {
  readonly dismissed: boolean;
  readonly recorded: boolean;
}

/**
 * Locks the cell, then looks for its record in a second statement: a statement that waited for the
 * lock still sees `records` as they were before the other transaction committed.
 */
export async function lockCell(
  client: pg.PoolClient,
  userId: number,
  id: number,
): Promise<LockedCell | undefined> {
  const cell = await client.query<{ dismissed: boolean }>(
    `SELECT dismissed_at IS NOT NULL AS dismissed
       FROM unsettled_cells WHERE id = $1 AND user_id = $2 FOR UPDATE`,
    [id, userId],
  );
  const row = cell.rows[0];
  if (!row) return undefined;
  const record = await client.query(
    'SELECT 1 FROM records WHERE user_id = $1 AND unsettled_cell_id = $2',
    [userId, id],
  );
  return { dismissed: row.dismissed, recorded: record.rowCount !== 0 };
}

export async function setDismissed(
  pool: pg.Pool,
  userId: number,
  id: number,
  dismissed: boolean,
): Promise<DismissResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const row = await lockCell(client, userId, id);
    let result: DismissResult;
    if (!row) {
      result = { kind: 'missing' };
    } else if (row.recorded) {
      result = { kind: 'recorded' };
    } else {
      await client.query(
        `UPDATE unsettled_cells SET dismissed_at = CASE WHEN $3 THEN now() END, updated_at = now()
          WHERE id = $1 AND user_id = $2`,
        [id, userId, dismissed],
      );
      const cell = await findCell(client, userId, id);
      if (!cell) throw new Error('a cell read in its own transaction is missing');
      result = { kind: 'changed', cell };
    }
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}
