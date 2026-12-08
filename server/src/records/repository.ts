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
  readonly unsettledCellId: number | null;
  readonly category: string | null;
  readonly labels: readonly string[];
  readonly createdAt: string;
}

export interface Classification {
  readonly category: string | null;
  readonly labels: readonly string[];
}

export interface NewRecord extends Classification {
  readonly occurredOn: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly direction: Direction;
  readonly label: string | null;
  readonly storageId: number | null;
  readonly unsettledCellId: number | null;
}

export interface Position {
  readonly periodStart: string;
  readonly id: number;
}

export interface ListFilter {
  readonly period: string | null;
  /** A block name, or null for records with no block; absent for every block. */
  readonly category?: string | null;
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
  unsettled_cell_id: number | null;
  category: string | null;
  labels: string[];
  created_at: Date;
}

const CATEGORY_NAME =
  '(SELECT c.name FROM categories AS c WHERE c.user_id = records.user_id AND c.id = records.category_id)';

// The block's own name is left out of the labels: the import tags some records with it.
export const COLUMNS = `id, occurred_on, period_start, period_end, amount_minor, currency, direction, label,
  storage_id, move_id, unsettled_cell_id, created_at,
  ${CATEGORY_NAME} AS category,
  ARRAY(SELECT t.name FROM record_tags AS rt JOIN tags AS t ON t.user_id = rt.user_id AND t.id = rt.tag_id
         WHERE rt.record_id = records.id AND t.name IS DISTINCT FROM ${CATEGORY_NAME}
         ORDER BY t.name) AS labels`;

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
    unsettledCellId: row.unsettled_cell_id,
    category: row.category,
    labels: row.labels,
    createdAt: row.created_at.toISOString(),
  };
}

export async function listRecords(
  pool: pg.Pool,
  userId: number,
  limit: number,
  after: Position | null,
  filter: ListFilter,
): Promise<MoneyRecord[]> {
  const byCategory = filter.category !== undefined;
  const { rows } = await pool.query<RecordRow>(
    `SELECT ${COLUMNS} FROM records
      WHERE user_id = $1
        AND ($3::date IS NULL OR (period_start, id) < ($3::date, $4::bigint))
        AND ($5::date IS NULL OR period_start = $5::date)
        AND (NOT $6::boolean OR category_id IS NOT DISTINCT FROM
              (SELECT c.id FROM categories AS c WHERE c.user_id = $1 AND c.name = $7::text))
        AND (NOT $6::boolean OR $7::text IS NULL OR category_id IS NOT NULL)
      ORDER BY period_start DESC, id DESC
      LIMIT $2`,
    [
      userId,
      limit,
      after?.periodStart ?? null,
      after?.id ?? null,
      filter.period,
      byCategory,
      filter.category ?? null,
    ],
  );
  return rows.map(toRecord);
}

export async function findRecord(
  pool: pg.Pool,
  userId: number,
  id: number,
): Promise<MoneyRecord | null> {
  const { rows } = await pool.query<RecordRow>(
    `SELECT ${COLUMNS} FROM records WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );
  const row = rows[0];
  return row ? toRecord(row) : null;
}

export type CreateResult =
  | { readonly kind: 'created'; readonly record: MoneyRecord }
  | { readonly kind: 'no_cell' }
  | { readonly kind: 'cell_settled' };

export async function createRecord(
  pool: pg.Pool,
  userId: number,
  input: NewRecord,
): Promise<CreateResult> {
  return inTransaction(pool, async (client) => {
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR SHARE', [userId]);
    if (input.unsettledCellId !== null) {
      const cell = await client.query<{ open: boolean }>(
        `SELECT dismissed_at IS NULL
                AND NOT EXISTS (SELECT 1 FROM records AS r WHERE r.unsettled_cell_id = c.id) AS open
           FROM unsettled_cells AS c
          WHERE c.id = $1 AND c.user_id = $2
          FOR UPDATE`,
        [input.unsettledCellId, userId],
      );
      const found = cell.rows[0];
      if (!found) return { kind: 'no_cell' };
      if (!found.open) return { kind: 'cell_settled' };
    }
    const inserted = await client.query<{ id: number }>(
      `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label, storage_id, unsettled_cell_id)
       SELECT $1, $2, p.period_start, p.period_end, $3, $4, $5, $6, $7, $8
         FROM period_for($1, $2) AS p
       RETURNING id`,
      [
        userId,
        input.occurredOn,
        input.amountMinor,
        input.currency,
        input.direction,
        input.label,
        input.storageId,
        input.unsettledCellId,
      ],
    );
    const id = inserted.rows[0]?.id;
    if (id === undefined) throw new Error('record insert returned no row');
    await classify(client, userId, id, input);
    return { kind: 'created', record: await readRecord(client, userId, id) };
  });
}

export async function classifyRecord(
  pool: pg.Pool,
  userId: number,
  id: number,
  classification: Classification,
): Promise<MoneyRecord | null> {
  return inTransaction(pool, async (client) => {
    const found = await client.query(
      'SELECT 1 FROM records WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [id, userId],
    );
    if (found.rowCount === 0) return null;
    await classify(client, userId, id, classification);
    await client.query(
      `UPDATE records SET user_classified_at = now(), updated_at = now(), version = version + 1
        WHERE id = $1 AND user_id = $2`,
      [id, userId],
    );
    return readRecord(client, userId, id);
  });
}

async function classify(
  client: pg.PoolClient,
  userId: number,
  recordId: number,
  { category, labels }: Classification,
): Promise<void> {
  let categoryId: number | null = null;
  if (category !== null) {
    await client.query(
      'INSERT INTO categories (user_id, name) VALUES ($1, $2) ON CONFLICT (user_id, name) DO NOTHING',
      [userId, category],
    );
    const found = await client.query<{ id: number }>(
      'SELECT id FROM categories WHERE user_id = $1 AND name = $2',
      [userId, category],
    );
    categoryId = found.rows[0]?.id ?? null;
  }
  await client.query('UPDATE records SET category_id = $3 WHERE id = $1 AND user_id = $2', [
    recordId,
    userId,
    categoryId,
  ]);
  await client.query('DELETE FROM record_tags WHERE record_id = $1 AND user_id = $2', [
    recordId,
    userId,
  ]);
  if (labels.length === 0) return;
  await client.query(
    `INSERT INTO tags (user_id, name) SELECT $1, unnest($2::text[])
     ON CONFLICT (user_id, name) DO NOTHING`,
    [userId, labels],
  );
  await client.query(
    `INSERT INTO record_tags (user_id, record_id, tag_id)
     SELECT $1, $2, t.id FROM tags AS t WHERE t.user_id = $1 AND t.name = ANY($3::text[])
     ON CONFLICT DO NOTHING`,
    [userId, recordId, labels],
  );
}

async function readRecord(client: pg.PoolClient, userId: number, id: number): Promise<MoneyRecord> {
  const { rows } = await client.query<RecordRow>(
    `SELECT ${COLUMNS} FROM records WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );
  const row = rows[0];
  if (!row) throw new Error('a record read in its own transaction is missing');
  return toRecord(row);
}

async function inTransaction<T>(
  pool: pg.Pool,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export type DeleteResult =
  { readonly deleted: false } | { readonly deleted: true; readonly moveId: number | null };

export async function deleteRecord(
  pool: pg.Pool,
  userId: number,
  id: number,
): Promise<DeleteResult> {
  return inTransaction(pool, async (client) => {
    const found = await client.query<{ move_id: number | null }>(
      'SELECT move_id FROM records WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [id, userId],
    );
    const row = found.rows[0];
    if (!row) return { deleted: false };
    if (row.move_id === null) {
      await client.query('DELETE FROM records WHERE id = $1 AND user_id = $2', [id, userId]);
    } else {
      await client.query('DELETE FROM moves WHERE id = $1 AND user_id = $2', [row.move_id, userId]);
    }
    return { deleted: true, moveId: row.move_id };
  });
}
