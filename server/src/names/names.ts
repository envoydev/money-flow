import type pg from 'pg';
import { KIND_PREFIXES, SHEET_CATEGORIES } from '../periods/category-kinds.ts';

/** Names are one per user whatever their case; every lookup goes through this fold. */
export function foldName(name: string): string {
  return name.toLowerCase();
}

const SHEET_SPELLING: ReadonlyMap<string, string> = new Map(
  SHEET_CATEGORIES.map((name) => [foldName(name), name]),
);

/** A name that says its kind keeps the spelling that `category_kind` reads; any other name stays as it is. */
function storedCategoryName(name: string): string {
  const folded = foldName(name);
  if (folded === 'pot') return folded;
  const prefix = Object.values(KIND_PREFIXES).find((known) => folded.startsWith(known));
  if (prefix !== undefined) return `${prefix}${name.slice(prefix.length)}`;
  return SHEET_SPELLING.get(folded) ?? name;
}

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

export function ensureCategories(
  client: pg.ClientBase,
  userId: number,
  names: readonly string[],
): Promise<Map<string, number>> {
  return ensureNames(client, 'categories', userId, names.map(storedCategoryName));
}

export async function findCategory(
  client: pg.ClientBase,
  userId: number,
  name: string,
): Promise<number | undefined> {
  const { rows } = await client.query<{ id: number }>(
    'SELECT id FROM categories WHERE user_id = $1 AND lower(name) = lower($2)',
    [userId, name],
  );
  return rows[0]?.id;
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
  nameUk: string | null,
): Promise<AddedName> {
  const inserted = await pool.query<{ id: number; name: string }>(
    `INSERT INTO ${table} (user_id, name, name_uk) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, lower(name)) DO NOTHING RETURNING id, name`,
    [userId, name, nameUk],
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

export function addCategory(
  pool: pg.Pool,
  userId: number,
  name: string,
  nameUk: string | null = null,
): Promise<AddedName> {
  return addName(pool, 'categories', userId, storedCategoryName(name), nameUk);
}

/** A field that is undefined keeps its stored value; null clears it. */
export interface CategoryChange {
  readonly icon?: string | null | undefined;
  readonly nameUk?: string | null | undefined;
}

export interface ChangedCategory {
  readonly id: number;
  readonly name: string;
  readonly icon: string | null;
  readonly nameUk: string | null;
}

/** Undefined when the user has no such category. */
export async function changeCategory(
  pool: pg.Pool,
  userId: number,
  name: string,
  change: CategoryChange,
): Promise<ChangedCategory | undefined> {
  // The list of names offers every sheet category, also one that is not stored yet.
  if (SHEET_SPELLING.has(foldName(name))) await addCategory(pool, userId, name);
  const { rows } = await pool.query<ChangedCategory>(
    `UPDATE categories
        SET icon = CASE WHEN $3 THEN $4 ELSE icon END,
            name_uk = CASE WHEN $5 THEN $6 ELSE name_uk END,
            updated_at = now(), version = version + 1
      WHERE user_id = $1 AND lower(name) = lower($2)
      RETURNING id, name, icon, name_uk AS "nameUk"`,
    [
      userId,
      name,
      change.icon !== undefined,
      change.icon ?? null,
      change.nameUk !== undefined,
      change.nameUk ?? null,
    ],
  );
  return rows[0];
}

export function addLabel(
  pool: pg.Pool,
  userId: number,
  name: string,
  nameUk: string | null = null,
): Promise<AddedName> {
  return addName(pool, 'tags', userId, name, nameUk);
}

/** The stored spelling; undefined when the user has no such label. */
export async function setLabelNameUk(
  pool: pg.Pool,
  userId: number,
  name: string,
  nameUk: string | null,
): Promise<{ readonly id: number; readonly name: string } | undefined> {
  const { rows } = await pool.query<{ id: number; name: string }>(
    `UPDATE tags SET name_uk = $3, updated_at = now(), version = version + 1
      WHERE user_id = $1 AND lower(name) = lower($2) RETURNING id, name`,
    [userId, name, nameUk],
  );
  return rows[0];
}
