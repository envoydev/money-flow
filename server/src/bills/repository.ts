import type pg from 'pg';
import { inTransaction } from '../db/transaction.ts';
import { CATEGORY_NAME } from '../records/filter.ts';
import { COLUMNS, type MoneyRecord, type RecordRow, toRecord } from '../records/repository.ts';

export type BillStatus = 'overdue' | 'to_pay' | 'set_aside' | 'paid';

export interface Bill extends MoneyRecord {
  readonly status: BillStatus;
  readonly paidOn: string | null;
}

export type PaymentResult =
  | { readonly kind: 'done'; readonly bill: Bill }
  | { readonly kind: 'missing' }
  | { readonly kind: 'not_planned' };

export interface Payment {
  readonly paidOn: string;
  readonly storageId: number | null;
}

interface BillRow extends RecordRow {
  paid_on: string | null;
}

const BILL_CATEGORIES = ['mandatory', 'planned', 'subscriptions'] as const;
const MAX_BILLS = 500;

function statusOf(row: BillRow, today: string): BillStatus {
  if (row.direction === 'transfer') return 'set_aside';
  if (row.direction !== 'planned') return 'paid';
  return (row.occurred_on ?? row.period_end) < today ? 'overdue' : 'to_pay';
}

function toBill(row: BillRow, today: string): Bill {
  return { ...toRecord(row), status: statusOf(row, today), paidOn: row.paid_on };
}

/** A paid row stays in the list whatever its category, so its payment can be undone. */
export async function listBills(
  pool: pg.Pool,
  userId: number,
  period: string,
  today: string,
): Promise<Bill[]> {
  const { rows } = await pool.query<BillRow>(
    `SELECT ${COLUMNS}, paid_on FROM records
      WHERE user_id = $1 AND period_start = $2::date
        AND (direction = 'planned' OR paid_on IS NOT NULL
             OR ${CATEGORY_NAME} = ANY($3::text[]))
      ORDER BY coalesce(occurred_on, period_end), id
      LIMIT ${MAX_BILLS}`,
    [userId, period, BILL_CATEGORIES],
  );
  return rows.map((row) => toBill(row, today));
}

async function lockBill(
  client: pg.PoolClient,
  userId: number,
  id: number,
): Promise<{ planned: boolean; paid: boolean } | undefined> {
  const { rows } = await client.query<{ planned: boolean; paid: boolean }>(
    `SELECT direction = 'planned' AS planned, paid_on IS NOT NULL AS paid
       FROM records WHERE id = $1 AND user_id = $2 FOR UPDATE`,
    [id, userId],
  );
  return rows[0];
}

/**
 * Runs `change` on a bill of the user unless it already is in the state the change gives:
 * a second click answers what the first one did.
 */
function settle(
  pool: pg.Pool,
  userId: number,
  id: number,
  today: string,
  isSettled: (bill: { planned: boolean; paid: boolean }) => boolean,
  change: (client: pg.PoolClient) => Promise<unknown>,
): Promise<PaymentResult> {
  return inTransaction(pool, async (client) => {
    // An import holds this row, and must not read the bill before a payment it would then lose.
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR SHARE', [userId]);
    const bill = await lockBill(client, userId, id);
    if (!bill) return { kind: 'missing' };
    if (!bill.planned && !bill.paid) return { kind: 'not_planned' };
    if (!isSettled(bill)) await change(client);
    const { rows } = await client.query<BillRow>(
      `SELECT ${COLUMNS}, paid_on FROM records WHERE id = $1 AND user_id = $2`,
      [id, userId],
    );
    const row = rows[0];
    if (!row) throw new Error('a bill locked in its own transaction is missing');
    return { kind: 'done', bill: toBill(row, today) };
  });
}

export function payBill(
  pool: pg.Pool,
  userId: number,
  id: number,
  { paidOn, storageId }: Payment,
): Promise<PaymentResult> {
  return settle(
    pool,
    userId,
    id,
    paidOn,
    (bill) => bill.paid,
    (client) =>
      client.query(
        `UPDATE records
            SET direction = 'spend', paid_on = $3::date, storage_id = $4,
                updated_at = now(), version = version + 1
          WHERE id = $1 AND user_id = $2`,
        [id, userId, paidOn, storageId],
      ),
  );
}

/** A planned row never has an account, so clearing it here loses only what paying it added. */
export function undoPayment(
  pool: pg.Pool,
  userId: number,
  id: number,
  today: string,
): Promise<PaymentResult> {
  return settle(
    pool,
    userId,
    id,
    today,
    (bill) => !bill.paid,
    (client) =>
      client.query(
        `UPDATE records
            SET direction = 'planned', paid_on = NULL, storage_id = NULL,
                updated_at = now(), version = version + 1
          WHERE id = $1 AND user_id = $2`,
        [id, userId],
      ),
  );
}
