import type pg from 'pg';
import { rollback } from '../db/transaction.ts';
import { COLUMNS, type MoneyRecord, type RecordRow, toRecord } from '../records/repository.ts';

export interface MoveSide {
  readonly storageId: number;
  readonly amountMinor: number;
  readonly currency: string;
}

export interface NewMove {
  readonly occurredOn: string;
  readonly from: MoveSide;
  readonly to: MoveSide;
}

export interface Move {
  readonly id: number;
  readonly records: readonly [MoneyRecord, MoneyRecord];
}

export async function createMove(pool: pg.Pool, userId: number, input: NewMove): Promise<Move> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const created = await client.query<{ id: number }>(
      'INSERT INTO moves (user_id) VALUES ($1) RETURNING id',
      [userId],
    );
    const moveId = created.rows[0]?.id;
    if (moveId === undefined) throw new Error('move insert returned no id');
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR SHARE', [userId]);
    const legs = await client.query<RecordRow>(
      `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, storage_id, move_id, counted)
       SELECT $1, $2::date, p.period_start, p.period_end, leg.amount_minor, leg.currency, 'transfer', leg.storage_id, $9, FALSE
         FROM period_for($1, $2::date) AS p
        CROSS JOIN (VALUES ($3::bigint, $4::text, $5::bigint), ($6::bigint, $7::text, $8::bigint))
              AS leg (amount_minor, currency, storage_id)
       RETURNING ${COLUMNS}`,
      [
        userId,
        input.occurredOn,
        -input.from.amountMinor,
        input.from.currency,
        input.from.storageId,
        input.to.amountMinor,
        input.to.currency,
        input.to.storageId,
        moveId,
      ],
    );
    await client.query('COMMIT');
    const [out, into] = [...legs.rows].sort((a, b) => a.amount_minor - b.amount_minor);
    if (!out || !into) throw new Error('move insert returned fewer than two legs');
    return { id: moveId, records: [toRecord(out), toRecord(into)] };
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}
