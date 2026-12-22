import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 13 });
  await pool.query(
    `WITH owner AS (INSERT INTO users (name, username, password_hash)
                    VALUES ('ZZ-user', 'zz-user', 'ZZ-hash') RETURNING id)
     INSERT INTO categories (user_id, name) SELECT id, 'ZZ-food' FROM owner`,
  );
});

afterAll(async () => {
  await pool.end();
});

describe('migration 0014 category icon', () => {
  it('goes up, down and up again, and leaves the categories as they were', async () => {
    const before = (await pool.query('SELECT * FROM categories')).rows;

    await migrate(pool, { upTo: 14 });
    expect((await pool.query('SELECT icon FROM categories')).rows).toEqual([{ icon: null }]);
    await pool.query(`UPDATE categories SET icon = 'cart-shopping'`);
    await down(pool, 13);

    expect((await pool.query('SELECT * FROM categories')).rows).toEqual(before);
    await migrate(pool, { upTo: 14 });
    expect((await pool.query('SELECT icon FROM categories')).rows).toEqual([{ icon: null }]);
  });

  it.each(['Cart', '<svg>', '', 'a'.repeat(41)])('refuses the icon key %j', async (icon) => {
    await migrate(pool, { upTo: 14 });

    await expect(pool.query('UPDATE categories SET icon = $1', [icon])).rejects.toMatchObject({
      code: '23514',
    });
  });
});
