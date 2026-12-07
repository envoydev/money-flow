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
  readonly storageId: number | null;
  readonly moveId: number | null;
  readonly createdAt: string;
}

export interface NewRecord {
  readonly occurredOn: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly direction: Direction;
  readonly label: string | null;
  readonly storageId: number | null;
}

export interface Position {
  readonly periodStart: string;
  readonly id: number;
}

export interface MonthRange {
  readonly from: string;
  readonly to: string;
}

export interface RecordRow {
  id: number;
  occurred_on: string | null;
  period_start: string;
  period_end: string;
  amount_minor: number;
  currency: string;
  direction: Direction;
  label: string | null;
  storage_id: number | null;
  move_id: number | null;
  created_at: Date;
}

export const COLUMNS =
  'id, occurred_on, period_start, period_end, amount_minor, currency, direction, label, storage_id, move_id, created_at';

export function toRecord(row: RecordRow): MoneyRecord {
  return {
    id: row.id,
    occurredOn: row.occurred_on,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    amountMinor: row.amount_minor,
    currency: row.currency,
    direction: row.direction,
    label: row.label,
    storageId: row.storage_id,
    moveId: row.move_id,
    createdAt: row.created_at.toISOString(),
  };
}

export async function listRecords(
  pool: pg.Pool,
  userId: number,
  limit: number,
  after: Position | null,
  month: MonthRange | null,
): Promise<MoneyRecord[]> {
  const { rows } = await pool.query<RecordRow>(
    `SELECT ${COLUMNS} FROM records
      WHERE user_id = $1
        AND ($3::date IS NULL OR (period_start, id) < ($3::date, $4::bigint))
        AND ($5::date IS NULL OR (period_start >= $5::date AND period_start < $6::date))
      ORDER BY period_start DESC, id DESC
      LIMIT $2`,
    [
      userId,
      limit,
      after?.periodStart ?? null,
      after?.id ?? null,
      month?.from ?? null,
      month?.to ?? null,
    ],
  );
  return rows.map(toRecord);
}

export async function createRecord(
  pool: pg.Pool,
  userId: number,
  input: NewRecord,
): Promise<MoneyRecord> {
  const { rows } = await pool.query<RecordRow>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label, storage_id)
     VALUES ($1, $2, $2, $2, $3, $4, $5, $6, $7)
     RETURNING ${COLUMNS}`,
    [
      userId,
      input.occurredOn,
      input.amountMinor,
      input.currency,
      input.direction,
      input.label,
      input.storageId,
    ],
  );
  const row = rows[0];
  if (!row) throw new Error('record insert returned no row');
  return toRecord(row);
}

export type DeleteResult =
  { readonly deleted: false } | { readonly deleted: true; readonly moveId: number | null };

export async function deleteRecord(
  pool: pg.Pool,
  userId: number,
  id: number,
): Promise<DeleteResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query<{ move_id: number | null }>(
      'SELECT move_id FROM records WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [id, userId],
    );
    const row = found.rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      return { deleted: false };
    }
    if (row.move_id === null) {
      await client.query('DELETE FROM records WHERE id = $1 AND user_id = $2', [id, userId]);
    } else {
      await client.query('DELETE FROM moves WHERE id = $1 AND user_id = $2', [row.move_id, userId]);
    }
    await client.query('COMMIT');
    return { deleted: true, moveId: row.move_id };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
