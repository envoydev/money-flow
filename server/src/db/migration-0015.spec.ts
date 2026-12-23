import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { SHEET_CATEGORIES } from '../periods/category-kinds.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();

const KINDS = {
  daily: 'sheet',
  pot: 'pot',
  'pot:': 'pot',
  'pot:ZZ-cafe': 'pot',
  'savings:': 'savings',
  'savings:ZZ-Банк': 'savings',
  'ZZ-custom': 'custom',
  potato: 'custom',
  savings: 'custom',
  'Savings:ZZ-x': 'custom',
  Income: 'custom',
};

async function addCategories(names: readonly string[]): Promise<void> {
  await pool.query(
    'INSERT INTO categories (user_id, name) SELECT u.id, n FROM users AS u, unnest($1::text[]) AS n',
    [names],
  );
}

async function kinds(): Promise<Record<string, string>> {
  const { rows } = await pool.query<{ name: string; kind: string }>(
    'SELECT name, kind FROM categories',
  );
  return Object.fromEntries(rows.map(({ name, kind }) => [name, kind]));
}

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 14 });
  await pool.query(
    `INSERT INTO users (name, username, password_hash) VALUES ('ZZ-user', 'zz-user', 'ZZ-hash')`,
  );
});

afterAll(async () => {
  await pool.end();
});

describe('migration 0015 category kind', () => {
  it('gives each name the kind the app read from it', async () => {
    await addCategories(Object.keys(KINDS));

    await migrate(pool, { upTo: 15 });

    expect(await kinds()).toEqual(KINDS);
  });

  it('gives a category added later its kind, by the app that does not know the column', async () => {
    await migrate(pool, { upTo: 15 });

    await addCategories(Object.keys(KINDS));

    expect(await kinds()).toEqual(KINDS);
  });

  it('knows every sheet category of the server', async () => {
    await migrate(pool, { upTo: 15 });

    await addCategories(SHEET_CATEGORIES);

    expect(Object.values(await kinds())).toEqual(SHEET_CATEGORIES.map(() => 'sheet'));
  });

  it('follows a new name and refuses a kind of its own', async () => {
    await migrate(pool, { upTo: 15 });
    await addCategories(['ZZ-car']);

    await pool.query(`UPDATE categories SET name = 'savings:ZZ-car'`);

    expect(await kinds()).toEqual({ 'savings:ZZ-car': 'savings' });
    await expect(pool.query(`UPDATE categories SET kind = 'pot'`)).rejects.toMatchObject({
      code: '428C9',
    });
  });

  it('goes up, down and up again, and leaves the categories as they were', async () => {
    await addCategories(Object.keys(KINDS));
    await pool.query(`UPDATE categories SET icon = 'cart-shopping' WHERE name = 'daily'`);
    const all = 'SELECT * FROM categories ORDER BY id';
    const before = (await pool.query(all)).rows;

    await migrate(pool, { upTo: 15 });
    await down(pool, 14);

    expect((await pool.query(all)).rows).toEqual(before);
    await migrate(pool, { upTo: 15 });
    expect(await kinds()).toEqual(KINDS);
  });
});
