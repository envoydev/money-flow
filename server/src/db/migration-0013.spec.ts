import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
let userId: number;
let categoryId: number;

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 12 });
  const user = await pool.query<{ id: number }>(
    `INSERT INTO users (name, username, password_hash)
     VALUES ('ZZ-user', 'zz-user', 'ZZ-hash') RETURNING id`,
  );
  userId = user.rows[0]!.id;
  const category = await pool.query<{ id: number }>(
    `INSERT INTO categories (user_id, name) VALUES ($1, 'savings:ZZ-car') RETURNING id`,
    [userId],
  );
  categoryId = category.rows[0]!.id;
});

afterAll(async () => {
  await pool.end();
});

function addGoal(targetMinor: number, owner = userId) {
  return pool.query(
    `INSERT INTO savings_goals (user_id, category_id, currency, target_minor)
     VALUES ($1, $2, 'UAH', $3)`,
    [owner, categoryId, targetMinor],
  );
}

describe('migration 0013 savings goals', () => {
  it('goes up, down and up again, and leaves the categories as they were', async () => {
    const before = (await pool.query('SELECT * FROM categories')).rows;

    await migrate(pool, { upTo: 13 });
    await addGoal(500_000);
    await down(pool, 12);

    expect((await pool.query('SELECT * FROM categories')).rows).toEqual(before);
    await migrate(pool, { upTo: 13 });
    expect((await pool.query('SELECT * FROM savings_goals')).rows).toEqual([]);
  });

  it('refuses a goal of nothing, a second goal and a goal on a category of someone else', async () => {
    await migrate(pool, { upTo: 13 });
    const other = await pool.query<{ id: number }>(
      `INSERT INTO users (name, username, password_hash)
       VALUES ('ZZ-other', 'zz-other', 'ZZ-hash') RETURNING id`,
    );

    await expect(addGoal(0)).rejects.toMatchObject({ code: '23514' });
    await expect(addGoal(100, other.rows[0]!.id)).rejects.toMatchObject({ code: '23503' });
    await addGoal(100);
    await expect(addGoal(200)).rejects.toMatchObject({ code: '23505' });
  });
});
