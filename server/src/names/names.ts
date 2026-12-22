import type pg from 'pg';
import { SHEET_BLOCKS } from '../periods/blocks.ts';

/** Names are one per user whatever their case; every lookup goes through this fold. */
export function foldName(name: string): string {
  return name.toLowerCase();
}

const SHEET_SPELLING: ReadonlyMap<string, string> = new Map(
  SHEET_BLOCKS.map((name) => [foldName(name), name]),
);

/** Ids by folded name; the first spelling given is the one stored for a new name. */
async function ensureNames(
  client: pg.ClientBase,
  table: 'categories' | 'tags',
  userId: number,
  names: readonly string[],
): Promise<Map<string, number>> {
  const spellings = new Map<string, string>();
  for (const name of names) {
    const folded = foldName(name);
    if (!spellings.has(folded)) spellings.set(folded, name);
  }
  if (spellings.size === 0) return new Map();
  await client.query(
    `INSERT INTO ${table} (user_id, name) SELECT $1, unnest($2::text[])
     ON CONFLICT (user_id, lower(name)) DO NOTHING`,
    [userId, [...spellings.values()]],
  );
  const { rows } = await client.query<{ id: number; name: string }>(
    `SELECT id, name FROM ${table} WHERE user_id = $1 AND lower(name) = ANY($2::text[])`,
    [userId, [...spellings.keys()]],
  );
  return new Map(rows.map((row) => [foldName(row.name), row.id]));
}

/** A category named like a sheet block is stored in the sheet's spelling. */
export function ensureCategories(
  client: pg.ClientBase,
  userId: number,
  names: readonly string[],
): Promise<Map<string, number>> {
  const spelled = names.map((name) => SHEET_SPELLING.get(foldName(name)) ?? name);
  return ensureNames(client, 'categories', userId, spelled);
}

export function ensureTags(
  client: pg.ClientBase,
  userId: number,
  names: readonly string[],
): Promise<Map<string, number>> {
  return ensureNames(client, 'tags', userId, names);
}

export interface AddedName {
  readonly id: number;
  readonly name: string;
  readonly created: boolean;
}

/** The unique index settles a race: the loser reads the row the winner stored. */
async function addName(
  pool: pg.Pool,
  table: 'categories' | 'tags',
  userId: number,
  name: string,
): Promise<AddedName> {
  const inserted = await pool.query<{ id: number; name: string }>(
    `INSERT INTO ${table} (user_id, name) VALUES ($1, $2)
     ON CONFLICT (user_id, lower(name)) DO NOTHING RETURNING id, name`,
    [userId, name],
  );
  const created = inserted.rows[0];
  if (created) return { ...created, created: true };
  const { rows } = await pool.query<{ id: number; name: string }>(
    `SELECT id, name FROM ${table} WHERE user_id = $1 AND lower(name) = lower($2)`,
    [userId, name],
  );
  const existing = rows[0];
  if (!existing) throw new Error(`a name that clashed in ${table} is gone`);
  return { ...existing, created: false };
}

export function addCategory(pool: pg.Pool, userId: number, name: string): Promise<AddedName> {
  return addName(pool, 'categories', userId, SHEET_SPELLING.get(foldName(name)) ?? name);
}

/** The stored spelling; undefined when the user has no such category. */
export async function setCategoryIcon(
  pool: pg.Pool,
  userId: number,
  name: string,
  icon: string | null,
): Promise<{ readonly id: number; readonly name: string } | undefined> {
  const { rows } = await pool.query<{ id: number; name: string }>(
    `UPDATE categories SET icon = $3, updated_at = now(), version = version + 1
      WHERE user_id = $1 AND lower(name) = lower($2) RETURNING id, name`,
    [userId, name, icon],
  );
  return rows[0];
}

export function addLabel(pool: pg.Pool, userId: number, name: string): Promise<AddedName> {
  return addName(pool, 'tags', userId, name);
}
