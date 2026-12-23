import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { migrate } from '../db/migrate.ts';
import { addCategory, ensureCategories, ensureTags } from './names.ts';

const pool = createTestPool();
let alice: TestUser;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  alice = await createTestUser(pool, 'alice');
});

afterAll(async () => {
  await pool.end();
});

async function stored(table: 'categories' | 'tags'): Promise<string[]> {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT name FROM ${table} WHERE user_id = $1 ORDER BY name`,
    [alice.id],
  );
  return rows.map((row) => row.name);
}

async function withClient<T>(run: (client: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    return await run(client);
  } finally {
    client.release();
  }
}

describe('the name fold', () => {
  it('lowercases Cyrillic and accented Latin letters the same way in JS and PostgreSQL', async () => {
    const words = ['ҐЄІЇ', 'ÀB', 'ZZ-Інвест'];
    const { rows } = await pool.query<{ folded: string[] }>(
      'SELECT array_agg(lower(w) ORDER BY i) AS folded FROM unnest($1::text[]) WITH ORDINALITY AS u (w, i)',
      [words],
    );
    expect(rows[0]!.folded).toEqual(words.map((word) => word.toLowerCase()));
  });
});

describe('ensureTags', () => {
  it('stores two spellings of one label once', async () => {
    const ids = await withClient((client) => ensureTags(client, alice.id, ['ZZ-Food', 'zz-food']));

    expect(await stored('tags')).toEqual(['ZZ-Food']);
    expect([...ids.keys()]).toEqual(['zz-food']);
  });
});

describe('ensureCategories', () => {
  it('returns the stored spelling for another spelling of the name', async () => {
    const first = await withClient((client) => ensureCategories(client, alice.id, ['ZZ-Car']));
    const second = await withClient((client) => ensureCategories(client, alice.id, ['ZZ-CAR']));

    expect(second.get('zz-car')).toBe(first.get('zz-car'));
    expect(await stored('categories')).toEqual(['ZZ-Car']);
  });

  it('stores a sheet category name in the sheet spelling', async () => {
    await withClient((client) => ensureCategories(client, alice.id, ['Daily']));

    expect(await stored('categories')).toEqual(['daily']);
  });

  it.each([
    ['Savings:ZZ-Car', 'savings:ZZ-Car'],
    ['POT:ZZ-Cafe', 'pot:ZZ-Cafe'],
    ['Pot', 'pot'],
    ['ZZ-Savings:x', 'ZZ-Savings:x'],
  ])('stores %s as %s, so that its kind is known', async (given, kept) => {
    await withClient((client) => ensureCategories(client, alice.id, [given]));
    expect(await stored('categories')).toEqual([kept]);

    await pool.query('DELETE FROM categories');
    expect((await addCategory(pool, alice.id, given)).name).toBe(kept);
  });

  it('returns an empty map for no names', async () => {
    const ids = await withClient((client) => ensureCategories(client, alice.id, []));

    expect(ids.size).toBe(0);
  });
});
