import type pg from 'pg';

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

export interface Storage {
  readonly id: number;
  readonly name: string;
  readonly kind: StorageKind;
  readonly balances: readonly Balance[];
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
  currency: string | null;
  amount_minor: number | null;
}

const LIST_SQL = `
  WITH mine AS (
    SELECT id, name, kind FROM storages
     WHERE user_id = $1
     ORDER BY name, id
     LIMIT ${MAX_STORAGES}
  ), movements AS (
    SELECT storage_id, currency, amount_minor FROM storage_openings WHERE user_id = $1
    UNION ALL
    SELECT storage_id, currency,
           CASE WHEN direction = 'spend' THEN -amount_minor ELSE amount_minor END
      FROM records
     WHERE user_id = $1 AND storage_id IS NOT NULL
  ), sums AS (
    SELECT storage_id, currency, SUM(amount_minor)::bigint AS amount_minor
      FROM movements
     GROUP BY storage_id, currency
  )
  SELECT m.id, m.name, m.kind, s.currency, s.amount_minor
    FROM mine m
    LEFT JOIN sums s ON s.storage_id = m.id
   ORDER BY m.name, m.id, s.currency`;

export async function listStorages(pool: pg.Pool, userId: number): Promise<Storage[]> {
  const { rows } = await pool.query<BalanceRow>(LIST_SQL, [userId]);
  const byId = new Map<number, { storage: Omit<Storage, 'balances'>; balances: Balance[] }>();
  for (const row of rows) {
    let entry = byId.get(row.id);
    if (!entry) {
      entry = { storage: { id: row.id, name: row.name, kind: row.kind }, balances: [] };
      byId.set(row.id, entry);
    }
    if (row.currency !== null && row.amount_minor !== null) {
      entry.balances.push({ currency: row.currency, amountMinor: row.amount_minor });
    }
  }
  return [...byId.values()].map(({ storage, balances }) => ({ ...storage, balances }));
}

export async function createStorage(
  pool: pg.Pool,
  userId: number,
  input: NewStorage,
): Promise<CreateStorageResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const counted = await client.query<{ n: number }>(
      'SELECT count(*)::bigint AS n FROM storages WHERE user_id = $1',
      [userId],
    );
    if ((counted.rows[0]?.n ?? 0) >= MAX_STORAGES) {
      await client.query('ROLLBACK');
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
    await client.query('COMMIT');
    const balances = [...input.openings].sort((a, b) => a.currency.localeCompare(b.currency));
    return { ok: true, storage: { id, name: input.name, kind: input.kind, balances } };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
