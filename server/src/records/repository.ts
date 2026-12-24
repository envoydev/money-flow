import type pg from 'pg';
import { inTransaction } from '../db/transaction.ts';
import { ensureCategories, ensureTags, foldName } from '../names/names.ts';
import { type CategoryKind, hiddenTagSql } from '../periods/category-kinds.ts';
import { shownText } from '../translations/shown-text.ts';
import { lockCell } from '../workbook/repository.ts';
import {
  CATEGORY_KIND,
  CATEGORY_NAME,
  filterSql,
  type RecordFilter,
  SAVING_NAME,
  VISIBLE_TAGS,
} from './filter.ts';
import { basisAfterChange, sameMarks } from './account.ts';
import { savingIdSql, savingRefusal, type SavingRefusal } from './saving.ts';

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
  readonly note: string | null;
  readonly storageId: number | null;
  /** The account comes from an import that could not prove it. */
  readonly storageGuessed: boolean;
  readonly moveId: number | null;
  /** The name of the saving that paid this spend; its balance goes down with it. */
  readonly saving: string | null;
  /** Imported from a workbook, so its amount, day, note and account change only there. */
  readonly fromSheet: boolean;
  readonly unsettledCellId: number | null;
  readonly category: string | null;
  readonly categoryKind: CategoryKind | null;
  readonly labels: readonly string[];
  readonly counted: boolean;
  /** Money that went out and came back, or the other way round; such a record never counts. */
  readonly cameBack: boolean;
  readonly createdAt: string;
}

export interface Classification {
  readonly category: string | null;
  readonly labels: readonly string[];
}

/** What a person may correct on a record of their own; an absent field stays as it is. */
export interface Correction {
  readonly occurredOn?: string;
  readonly amountMinor?: number;
  readonly note?: string | null;
  readonly storageId?: number | null;
  readonly saving?: string | null;
}

export interface RecordChange extends Classification {
  /** Whether the record enters the totals; absent keeps it as it is. */
  readonly counted?: boolean;
  /** True takes the record out of the totals; absent keeps the mark, unless the record counts again. */
  readonly cameBack?: boolean;
  readonly correction?: Correction;
}

export interface NewRecord extends Classification {
  readonly occurredOn: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly direction: Direction;
  readonly note: string | null;
  readonly storageId: number | null;
  readonly saving: string | null;
  readonly unsettledCellId: number | null;
  readonly counted: boolean;
  readonly cameBack: boolean;
}

export interface Position {
  readonly periodStart: string;
  /** The record's day, or its period's first day when it has none. */
  readonly day: string;
  readonly id: number;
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
  storage_guessed: boolean;
  move_id: number | null;
  saving: string | null;
  source_cell_id: number | null;
  unsettled_cell_id: number | null;
  category: string | null;
  category_kind: CategoryKind | null;
  labels: string[];
  counted: boolean;
  came_back: boolean;
  created_at: Date;
}

/** Money that comes in, goes out, or is put into or taken out of savings has an account; nothing else does. */
async function canNameStorage(
  client: pg.PoolClient,
  direction: Direction,
  category: string | null,
): Promise<boolean> {
  if (direction !== 'transfer') return direction === 'income' || direction === 'spend';
  const { rows } = await client.query<{ kind: CategoryKind | null }>(
    'SELECT category_kind($1) AS kind',
    [category],
  );
  return rows[0]?.kind === 'savings';
}

export const COLUMNS = `id, occurred_on, period_start, period_end, amount_minor, currency, direction,
  storage_id, storage_basis IS NOT DISTINCT FROM 'guess' AS storage_guessed,
  move_id, unsettled_cell_id, source_cell_id, counted, came_back, created_at,
  ${shownText('records')} AS label,
  ${CATEGORY_NAME} AS category, ${CATEGORY_KIND} AS category_kind, ${SAVING_NAME} AS saving,
  ARRAY(SELECT t.name FROM ${VISIBLE_TAGS} ORDER BY t.name) AS labels`;

export function toRecord(row: RecordRow): MoneyRecord {
  return {
    id: row.id,
    occurredOn: row.occurred_on,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    amountMinor: row.amount_minor,
    currency: row.currency,
    direction: row.direction,
    note: row.label,
    storageId: row.storage_id,
    storageGuessed: row.storage_guessed,
    moveId: row.move_id,
    saving: row.saving,
    unsettledCellId: row.unsettled_cell_id,
    fromSheet: row.source_cell_id !== null,
    category: row.category,
    categoryKind: row.category_kind,
    labels: row.labels,
    counted: row.counted,
    cameBack: row.came_back,
    createdAt: row.created_at.toISOString(),
  };
}

export async function listRecords(
  pool: pg.Pool,
  userId: number,
  limit: number,
  after: Position | null,
  filter: RecordFilter,
): Promise<MoneyRecord[]> {
  const { where, values } = filterSql(userId, filter);
  const bind = (value: unknown): string => `$${values.push(value)}`;
  const page =
    after === null
      ? ''
      : `AND (period_start, coalesce(occurred_on, period_start), id)
             < (${bind(after.periodStart)}::date, ${bind(after.day)}::date, ${bind(after.id)}::bigint)`;
  const { rows } = await pool.query<RecordRow>(
    `SELECT ${COLUMNS} FROM records
      WHERE ${where}
        ${page}
      ORDER BY period_start DESC, coalesce(occurred_on, period_start) DESC, id DESC
      LIMIT ${bind(limit)}`,
    values,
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
  | { readonly kind: 'storage_needs_direction' }
  | { readonly kind: 'refused'; readonly why: SavingRefusal }
  | { readonly kind: 'no_cell' }
  | { readonly kind: 'cell_settled' };

export async function createRecord(
  pool: pg.Pool,
  userId: number,
  input: NewRecord,
): Promise<CreateResult> {
  return inTransaction(pool, async (client) => {
    if (
      input.storageId !== null &&
      !(await canNameStorage(client, input.direction, input.category))
    ) {
      return { kind: 'storage_needs_direction' };
    }
    const why = await savingRefusal(client, userId, input);
    if (why !== null) return { kind: 'refused', why };
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR SHARE', [userId]);
    if (input.unsettledCellId !== null) {
      const cell = await lockCell(client, userId, input.unsettledCellId);
      if (!cell) return { kind: 'no_cell' };
      if (cell.dismissed || cell.recorded) return { kind: 'cell_settled' };
    }
    const inserted = await client.query<{ id: number }>(
      `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label, storage_id, unsettled_cell_id, counted, came_back, saving_id)
       SELECT $1, $2, p.period_start, p.period_end, $3, $4, $5, $6, $7, $8, $9, $10,
              ${savingIdSql('$1', '$11')}
         FROM period_for($1, $2) AS p
       RETURNING id`,
      [
        userId,
        input.occurredOn,
        input.amountMinor,
        input.currency,
        input.direction,
        input.note,
        input.storageId,
        input.unsettledCellId,
        input.counted && !input.cameBack,
        input.cameBack,
        input.saving,
      ],
    );
    const id = inserted.rows[0]?.id;
    if (id === undefined) throw new Error('record insert returned no row');
    await classify(client, userId, id, input);
    return { kind: 'created', record: await readRecord(client, userId, id) };
  });
}

interface LockedRow {
  id: number;
  move_id: number | null;
  source_cell_id: number | null;
  direction: Direction;
  storage_id: number | null;
  bank_ref: string | null;
  paid_on: string | null;
  saving: string | null;
}

/** Locks the record and, for a leg of a move, the other leg: always in id order, so two requests cannot deadlock. */
async function lockWithMove(
  client: pg.PoolClient,
  userId: number,
  id: number,
): Promise<LockedRow[]> {
  const { rows } = await client.query<LockedRow>(
    `SELECT id, move_id, source_cell_id, direction, storage_id, bank_ref, paid_on, ${SAVING_NAME} AS saving FROM records
      WHERE user_id = $2
        AND (id = $1 OR move_id = (SELECT move_id FROM records WHERE id = $1 AND user_id = $2))
      ORDER BY id
      FOR UPDATE`,
    [id, userId],
  );
  return rows;
}

export type ChangeRefusal =
  'missing' | 'sheet_record' | 'move_leg' | 'storage_needs_direction' | SavingRefusal;

export type ChangeResult =
  | { readonly kind: 'changed'; readonly record: MoneyRecord }
  | { readonly kind: 'refused'; readonly why: ChangeRefusal };

/** A sheet holds no account, so an import keeps the user's; everything else it would write back. */
function changesAccountOnly(row: LockedRow, correction: Correction): boolean {
  const { storageId: _account, ...rest } = correction;
  return row.saving === null && Object.values(rest).every((value) => value === undefined);
}

async function refusalOf(
  client: pg.PoolClient,
  userId: number,
  row: LockedRow,
  change: RecordChange,
): Promise<ChangeRefusal | null> {
  const { correction } = change;
  if (correction && row.source_cell_id !== null && !changesAccountOnly(row, correction)) {
    return 'sheet_record';
  }
  if ((correction || change.cameBack) && row.move_id !== null) return 'move_leg';
  if (row.move_id !== null) return null;
  const storageId = correction?.storageId === undefined ? row.storage_id : correction.storageId;
  if (storageId !== null && !(await canNameStorage(client, row.direction, change.category))) {
    return 'storage_needs_direction';
  }
  const saving = correction?.saving === undefined ? row.saving : correction.saving;
  return savingRefusal(client, userId, {
    direction: row.direction,
    storageId,
    category: change.category,
    saving,
  });
}

async function correct(
  client: pg.PoolClient,
  userId: number,
  id: number,
  row: LockedRow,
  { occurredOn, amountMinor, note, storageId, saving }: Correction,
): Promise<void> {
  const values: unknown[] = [id, userId];
  const bind = (value: unknown): string => `$${values.push(value)}`;
  const sets: string[] = [];
  if (amountMinor !== undefined) sets.push(`amount_minor = ${bind(amountMinor)}`);
  if (note !== undefined) sets.push(`label = ${bind(note)}`);
  if (storageId !== undefined) sets.push(`storage_id = ${bind(storageId)}`);
  if (saving !== undefined) sets.push(`saving_id = ${savingIdSql('$2', bind(saving))}`);
  if (storageId !== undefined || saving !== undefined) {
    const basis = basisAfterChange({
      fromSheet: row.source_cell_id !== null,
      fromBank: row.bank_ref !== null,
      paidInApp: row.paid_on !== null,
      storageId: storageId === undefined ? row.storage_id : storageId,
      saving: saving === undefined ? row.saving : saving,
    });
    sets.push(`storage_basis = ${bind(basis)}`);
  }
  if (occurredOn !== undefined) {
    const day = `${bind(occurredOn)}::date`;
    sets.push(
      `occurred_on = ${day}`,
      `(period_start, period_end) = (SELECT p.period_start, p.period_end FROM period_for($2, ${day}) AS p)`,
    );
  }
  if (sets.length === 0) return;
  await client.query(
    `UPDATE records SET ${sets.join(', ')} WHERE id = $1 AND user_id = $2`,
    values,
  );
}

export async function changeRecord(
  pool: pg.Pool,
  userId: number,
  id: number,
  change: RecordChange,
): Promise<ChangeResult> {
  return inTransaction(pool, async (client) => {
    // A new day sets the period again, so the start day must not change meanwhile.
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR SHARE', [userId]);
    const locked = await lockWithMove(client, userId, id);
    const row = locked.find((leg) => leg.id === id);
    if (!row) return { kind: 'refused', why: 'missing' };
    const why = await refusalOf(client, userId, row, change);
    if (why !== null) return { kind: 'refused', why };
    const namesAccount = change.correction?.storageId !== undefined;
    const accountOnly = namesAccount && sameMarks(await readRecord(client, userId, id), change);
    await classify(client, userId, id, change);
    if (change.correction) await correct(client, userId, id, row, change.correction);
    await mark(
      client,
      userId,
      locked.map((leg) => leg.id),
      change,
    );
    await client.query(
      `UPDATE records
          SET user_classified_at = CASE WHEN $3 THEN user_classified_at ELSE now() END,
              updated_at = now(), version = version + 1
        WHERE id = $1 AND user_id = $2`,
      [id, userId, accountOnly],
    );
    return { kind: 'changed', record: await readRecord(client, userId, id) };
  });
}

async function mark(
  client: pg.PoolClient,
  userId: number,
  ids: readonly number[],
  change: RecordChange,
): Promise<void> {
  const counted = change.cameBack ? false : change.counted;
  const cameBack = change.cameBack ?? (counted ? false : undefined);
  if (counted === undefined && cameBack === undefined) return;
  await client.query(
    `UPDATE records SET counted = coalesce($3, counted), came_back = coalesce($4, came_back)
      WHERE user_id = $1 AND id = ANY($2::bigint[])`,
    [userId, ids, counted ?? null, cameBack ?? null],
  );
}

async function classify(
  client: pg.PoolClient,
  userId: number,
  recordId: number,
  { category, labels }: Classification,
): Promise<void> {
  let categoryId: number | null = null;
  if (category !== null) {
    const ids = await ensureCategories(client, userId, [category]);
    categoryId = ids.get(foldName(category)) ?? null;
  }
  await client.query('UPDATE records SET category_id = $3 WHERE id = $1 AND user_id = $2', [
    recordId,
    userId,
    categoryId,
  ]);
  // The flag and own-category tags are the sheets' own; only the user's labels are replaced.
  await client.query(
    `DELETE FROM record_tags AS rt USING tags AS t
      WHERE rt.record_id = $1 AND rt.user_id = $2 AND t.user_id = rt.user_id AND t.id = rt.tag_id
        AND NOT ${hiddenTagSql('t.name', '(SELECT c.name FROM categories AS c WHERE c.user_id = $2 AND c.id = $3)')}`,
    [recordId, userId, categoryId],
  );
  if (labels.length === 0) return;
  const tagIds = await ensureTags(client, userId, labels);
  await client.query(
    `INSERT INTO record_tags (user_id, record_id, tag_id)
     SELECT $1, $2, unnest($3::bigint[])
     ON CONFLICT DO NOTHING`,
    [userId, recordId, [...tagIds.values()]],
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

export type DeleteResult =
  | { readonly kind: 'deleted'; readonly moveId: number | null }
  | { readonly kind: 'refused'; readonly why: 'missing' | 'sheet_record' };

export async function deleteRecord(
  pool: pg.Pool,
  userId: number,
  id: number,
): Promise<DeleteResult> {
  return inTransaction(pool, async (client) => {
    const locked = await lockWithMove(client, userId, id);
    const row = locked.find((leg) => leg.id === id);
    if (!row) return { kind: 'refused', why: 'missing' };
    // The next import would load the row again.
    if (row.source_cell_id !== null) return { kind: 'refused', why: 'sheet_record' };
    if (row.move_id === null) {
      await client.query('DELETE FROM records WHERE id = $1 AND user_id = $2', [id, userId]);
    } else {
      await client.query('DELETE FROM moves WHERE id = $1 AND user_id = $2', [row.move_id, userId]);
    }
    return { kind: 'deleted', moveId: row.move_id };
  });
}
