import type pg from 'pg';
import { inTransaction } from '../db/transaction.ts';

export const STORAGE_KINDS = [
  'wallet',
  'bank_account',
  'vault',
  'home_savings',
  'savings',
  'other',
] as const;
export type StorageKind = (typeof STORAGE_KINDS)[number];

export const MAX_STORAGES = 100;

export interface Balance {
  readonly currency: string;
  readonly amountMinor: number;
}

/** What an account holds now, with the day and the source of the amount that it starts from. */
export interface StorageBalance extends Balance {
  readonly asOf: string | null;
  readonly fromBank: boolean;
}

export interface Storage {
  readonly id: number;
  readonly name: string;
  readonly kind: StorageKind;
  readonly archived: boolean;
  readonly balances: readonly StorageBalance[];
}

export interface NewStorage {
  readonly name: string;
  readonly kind: StorageKind;
  readonly openings: readonly Balance[];
}

export type CreateStorageResult =
  | { readonly ok: true; readonly storage: Storage }
  | { readonly ok: false; readonly reason: 'limit' };

interface BalanceRow {
  id: number;
  name: string;
  kind: StorageKind;
  archived: boolean;
  currency: string | null;
  amount_minor: number | null;
  as_of: string | null;
  from_bank: boolean | null;
}

const SIGNED_AMOUNT = `CASE WHEN r.direction = 'spend' OR (r.direction = 'transfer' AND r.move_id IS NULL)
                THEN -r.amount_minor ELSE r.amount_minor END`;

// A paid bill keeps the day it was due in occurred_on.
const RECORD_DAY = 'COALESCE(r.paid_on, r.occurred_on)';

// A record with a basis only says where its money came from: the incomes beside it are not there, so
// counting it would make the balance false. An amount of the bank is the money at the end of its day,
// one of the user the money at the start of it.
const LIST_SQL = `
  WITH mine AS (
    SELECT id, name, kind, archived_at IS NOT NULL AS archived FROM storages
     WHERE user_id = $1
     ORDER BY name, id
     LIMIT ${MAX_STORAGES}
  ), movements AS (
    SELECT storage_id, currency, amount_minor FROM storage_openings WHERE user_id = $1
    UNION ALL
    SELECT r.storage_id, r.currency, ${SIGNED_AMOUNT}
      FROM records r
      LEFT JOIN storage_openings o
        ON o.user_id = r.user_id AND o.storage_id = r.storage_id AND o.currency = r.currency
     WHERE r.user_id = $1 AND r.storage_id IS NOT NULL AND r.storage_basis IS NULL
       AND (o.as_of IS NULL
            OR ((${RECORD_DAY} > o.as_of OR (${RECORD_DAY} = o.as_of AND NOT o.from_bank))
                AND ($2::date IS NULL OR ${RECORD_DAY} <= $2::date)))
  ), sums AS (
    SELECT storage_id, currency, SUM(amount_minor)::bigint AS amount_minor
      FROM movements
     GROUP BY storage_id, currency
  )
  SELECT m.id, m.name, m.kind, m.archived, s.currency, s.amount_minor, o.as_of, o.from_bank
    FROM mine m
    LEFT JOIN sums s ON s.storage_id = m.id
    LEFT JOIN storage_openings o
      ON o.user_id = $1 AND o.storage_id = m.id AND o.currency = s.currency
   ORDER BY m.name, m.id, s.currency`;

/**
 * Lists the accounts of a user with their balances.
 * @param today - The day of the reader: a record of a later day does not yet move an amount that has a
 *   day. Without it there is no such limit.
 */
export async function listStorages(
  pool: pg.Pool,
  userId: number,
  today?: string,
): Promise<Storage[]> {
  const { rows } = await pool.query<BalanceRow>(LIST_SQL, [userId, today ?? null]);
  const byId = new Map<
    number,
    { storage: Omit<Storage, 'balances'>; balances: StorageBalance[] }
  >();
  for (const row of rows) {
    let entry = byId.get(row.id);
    if (!entry) {
      entry = {
        storage: { id: row.id, name: row.name, kind: row.kind, archived: row.archived },
        balances: [],
      };
      byId.set(row.id, entry);
    }
    if (row.currency !== null && row.amount_minor !== null) {
      entry.balances.push({
        currency: row.currency,
        amountMinor: row.amount_minor,
        asOf: row.as_of,
        fromBank: row.from_bank ?? false,
      });
    }
  }
  return [...byId.values()].map(({ storage, balances }) => ({ ...storage, balances }));
}

export async function createStorage(
  pool: pg.Pool,
  userId: number,
  input: NewStorage,
): Promise<CreateStorageResult> {
  return inTransaction(pool, async (client) => {
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const counted = await client.query<{ n: number }>(
      'SELECT count(*)::bigint AS n FROM storages WHERE user_id = $1',
      [userId],
    );
    if ((counted.rows[0]?.n ?? 0) >= MAX_STORAGES) {
      return { ok: false, reason: 'limit' };
    }
    const inserted = await client.query<{ id: number }>(
      'INSERT INTO storages (user_id, name, kind) VALUES ($1, $2, $3) RETURNING id',
      [userId, input.name, input.kind],
    );
    const id = inserted.rows[0]?.id;
    if (id === undefined) throw new Error('storage insert returned no id');
    if (input.openings.length > 0) {
      await client.query(
        `INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor)
         SELECT $1, $2, opening.currency, opening.amount_minor
           FROM unnest($3::text[], $4::bigint[]) AS opening (currency, amount_minor)`,
        [
          userId,
          id,
          input.openings.map((o) => o.currency),
          input.openings.map((o) => o.amountMinor),
        ],
      );
    }
    const balances = input.openings
      .map(({ currency, amountMinor }) => ({ currency, amountMinor, asOf: null, fromBank: false }))
      .sort((a, b) => a.currency.localeCompare(b.currency));
    return {
      ok: true,
      storage: { id, name: input.name, kind: input.kind, archived: false, balances },
    };
  });
}

export interface BalanceCount extends Balance {
  readonly today: string;
}

/**
 * Saves how much money of one currency the user counted in an account today. The stored amount is the
 * one at the start of the day: the count without what the records of the day moved, because the user
 * counted after them.
 * @returns False when the user has no such account.
 */
export async function setBalance(
  pool: pg.Pool,
  userId: number,
  id: number,
  { currency, amountMinor, today }: BalanceCount,
): Promise<boolean> {
  return inTransaction(pool, async (client) => {
    // A new or changed record takes FOR SHARE here, so none falls between the sum and the write.
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const { rowCount } = await client.query(
      `INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor, as_of, from_bank)
       SELECT s.user_id, s.id, $3, $4::bigint - COALESCE((
                SELECT SUM(${SIGNED_AMOUNT})
                  FROM records r
                 WHERE r.user_id = s.user_id AND r.storage_id = s.id AND r.currency = $3
                   AND r.storage_basis IS NULL AND ${RECORD_DAY} = $5::date), 0), $5::date, FALSE
         FROM storages s
        WHERE s.user_id = $1 AND s.id = $2
       ON CONFLICT (storage_id, currency) DO UPDATE
         SET amount_minor = EXCLUDED.amount_minor,
             as_of = EXCLUDED.as_of,
             from_bank = FALSE,
             updated_at = now()`,
      [userId, id, currency, amountMinor, today],
    );
    return rowCount === 1;
  });
}

export interface StorageChange {
  readonly name?: string;
  readonly archived?: boolean;
}

export async function updateStorage(
  pool: pg.Pool,
  userId: number,
  id: number,
  change: StorageChange,
): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE storages
        SET name = COALESCE($3, name),
            archived_at = CASE
              WHEN $4::boolean IS NULL THEN archived_at
              WHEN $4::boolean THEN COALESCE(archived_at, now())
              ELSE NULL
            END,
            updated_at = now(),
            version = version + 1
      WHERE user_id = $1 AND id = $2`,
    [userId, id, change.name ?? null, change.archived ?? null],
  );
  return rowCount === 1;
}

export async function deleteStorage(pool: pg.Pool, userId: number, id: number): Promise<boolean> {
  const { rowCount } = await pool.query('DELETE FROM storages WHERE user_id = $1 AND id = $2', [
    userId,
    id,
  ]);
  return rowCount === 1;
}
