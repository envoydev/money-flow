import type pg from 'pg';
import { inTransaction } from '../db/transaction.ts';
import { ensureCategories, ensureTags, foldName } from '../names/names.ts';
import type { BankRow } from './rows.ts';

const SPEND_CATEGORY = 'daily';
const SAME_AMOUNT_MINOR = 100;
const SAME_PURCHASE_DAYS = 3;

export interface BankAddOptions {
  readonly dryRun: boolean;
  readonly keepBoth: boolean;
}

/** A row of the file, by its position from 1, and the app records that may be the same purchase. */
export interface TypedInApp {
  readonly position: number;
  readonly recordIds: readonly number[];
}

export type BankAddResult =
  | { readonly kind: 'no-user' }
  | {
      readonly kind: 'done';
      readonly added: number;
      readonly alreadyThere: number;
      readonly typedInApp: readonly TypedInApp[];
    };

async function storedRefs(
  client: pg.ClientBase,
  userId: number,
  rows: readonly BankRow[],
): Promise<ReadonlySet<string>> {
  const { rows: found } = await client.query<{ bank_ref: string }>(
    'SELECT bank_ref FROM records WHERE user_id = $1 AND bank_ref = ANY($2::text[])',
    [userId, rows.map(({ bankRef }) => bankRef)],
  );
  return new Set(found.map(({ bank_ref }) => bank_ref));
}

/** App records with no bank id that are near a row in day and amount, by the bank id of the row. */
async function typedRecords(
  client: pg.ClientBase,
  userId: number,
  rows: readonly BankRow[],
): Promise<ReadonlyMap<string, readonly number[]>> {
  const { rows: found } = await client.query<{ bank_ref: string; ids: number[] }>(
    `SELECT b.bank_ref, array_agg(r.id ORDER BY r.id) AS ids
       FROM unnest($2::text[], $3::date[], $4::bigint[], $5::text[]) AS b (bank_ref, day, amount_minor, currency)
       JOIN records AS r
         ON r.user_id = $1
        AND r.source_cell_id IS NULL
        AND r.bank_ref IS NULL
        AND r.currency = b.currency
        AND abs(r.amount_minor - b.amount_minor) <= $6
        AND abs(coalesce(r.paid_on, r.occurred_on) - b.day) <= $7
      GROUP BY b.bank_ref`,
    [
      userId,
      rows.map(({ bankRef }) => bankRef),
      rows.map(({ day }) => day),
      rows.map(({ amountMinor }) => amountMinor),
      rows.map(({ currency }) => currency),
      SAME_AMOUNT_MINOR,
      SAME_PURCHASE_DAYS,
    ],
  );
  return new Map(found.map(({ bank_ref, ids }) => [bank_ref, ids]));
}

async function insertRow(
  client: pg.ClientBase,
  userId: number,
  row: BankRow,
  categoryId: number | null,
  tagIds: readonly number[],
): Promise<void> {
  const { rows } = await client.query<{ id: number }>(
    `INSERT INTO records (user_id, category_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label, bank_ref)
     SELECT $1, $2, $3, p.period_start, p.period_end, $4, $5, $6, $7, $8
       FROM period_for($1, $3) AS p
     RETURNING id`,
    [
      userId,
      categoryId,
      row.day,
      row.amountMinor,
      row.currency,
      row.direction,
      row.note,
      row.bankRef,
    ],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('record insert returned no row');
  await client.query(
    'INSERT INTO record_tags (user_id, record_id, tag_id) SELECT $1, $2, unnest($3::bigint[])',
    [userId, id, tagIds],
  );
}

async function insertRows(
  client: pg.ClientBase,
  userId: number,
  rows: readonly BankRow[],
): Promise<void> {
  const categories = await ensureCategories(client, userId, [SPEND_CATEGORY]);
  const tags = await ensureTags(
    client,
    userId,
    rows.flatMap(({ labels }) => labels),
  );
  for (const row of rows) {
    const categoryId = row.direction === 'spend' ? (categories.get(SPEND_CATEGORY) ?? null) : null;
    const tagIds = row.labels.flatMap((label) => tags.get(foldName(label)) ?? []);
    await insertRow(client, userId, row, categoryId, tagIds);
  }
}

/** Adds the rows that the user does not have yet, all of them or none. */
export function addBankRows(
  pool: pg.Pool,
  username: string,
  rows: readonly BankRow[],
  { dryRun, keepBoth }: BankAddOptions,
): Promise<BankAddResult> {
  return inTransaction(pool, async (client) => {
    const { rows: users } = await client.query<{ id: number }>(
      'SELECT id FROM users WHERE username = $1 FOR SHARE',
      [username],
    );
    const userId = users[0]?.id;
    if (userId === undefined) return { kind: 'no-user' };
    const stored = await storedRefs(client, userId, rows);
    const typed = keepBoth
      ? new Map<string, readonly number[]>()
      : await typedRecords(client, userId, rows);
    const missing = rows.filter(({ bankRef }) => !stored.has(bankRef));
    const toAdd = missing.filter(({ bankRef }) => !typed.has(bankRef));
    if (!dryRun && toAdd.length > 0) await insertRows(client, userId, toAdd);
    return {
      kind: 'done',
      added: toAdd.length,
      alreadyThere: rows.length - missing.length,
      typedInApp: missing.flatMap((row) => {
        const recordIds = typed.get(row.bankRef);
        return recordIds ? [{ position: rows.indexOf(row) + 1, recordIds }] : [];
      }),
    };
  });
}
