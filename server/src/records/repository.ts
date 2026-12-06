import type pg from 'pg';

export const DIRECTIONS = ['income', 'spend', 'transfer', 'carry_over', 'planned'] as const;
export type Direction = (typeof DIRECTIONS)[number];

export interface MoneyRecord {
  readonly id: number;
  readonly occurredOn: string | null;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly direction: Direction;
  readonly label: string | null;
  readonly createdAt: string;
}

export interface NewRecord {
  readonly occurredOn: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly direction: Direction;
  readonly label: string | null;
}

export interface Position {
  readonly periodStart: string;
  readonly id: number;
}

interface RecordRow {
  id: number;
  occurred_on: string | null;
  period_start: string;
  period_end: string;
  amount_minor: number;
  currency: string;
  direction: Direction;
  label: string | null;
  created_at: Date;
}

const COLUMNS =
  'id, occurred_on, period_start, period_end, amount_minor, currency, direction, label, created_at';

function toRecord(row: RecordRow): MoneyRecord {
  return {
    id: row.id,
    occurredOn: row.occurred_on,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    amountMinor: row.amount_minor,
    currency: row.currency,
    direction: row.direction,
    label: row.label,
    createdAt: row.created_at.toISOString(),
  };
}

export async function listRecords(
  pool: pg.Pool,
  userId: number,
  limit: number,
  after: Position | null,
): Promise<MoneyRecord[]> {
  const { rows } = after
    ? await pool.query<RecordRow>(
        `SELECT ${COLUMNS} FROM records
          WHERE user_id = $1 AND (period_start, id) < ($3::date, $4::bigint)
          ORDER BY period_start DESC, id DESC
          LIMIT $2`,
        [userId, limit, after.periodStart, after.id],
      )
    : await pool.query<RecordRow>(
        `SELECT ${COLUMNS} FROM records
          WHERE user_id = $1
          ORDER BY period_start DESC, id DESC
          LIMIT $2`,
        [userId, limit],
      );
  return rows.map(toRecord);
}

export async function createRecord(
  pool: pg.Pool,
  userId: number,
  input: NewRecord,
): Promise<MoneyRecord> {
  const { rows } = await pool.query<RecordRow>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label)
     VALUES ($1, $2, $2, $2, $3, $4, $5, $6)
     RETURNING ${COLUMNS}`,
    [userId, input.occurredOn, input.amountMinor, input.currency, input.direction, input.label],
  );
  const row = rows[0];
  if (!row) throw new Error('record insert returned no row');
  return toRecord(row);
}

export async function deleteRecord(pool: pg.Pool, userId: number, id: number): Promise<boolean> {
  const { rowCount } = await pool.query('DELETE FROM records WHERE id = $1 AND user_id = $2', [
    id,
    userId,
  ]);
  return rowCount === 1;
}
