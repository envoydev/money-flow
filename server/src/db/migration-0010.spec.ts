import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
let userId: number;
let categoryId: number;

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 10 });
  const user = await pool.query<{ id: number }>(
    `INSERT INTO users (name, username, password_hash)
     VALUES ('ZZ-user', 'zz-user', 'ZZ-hash') RETURNING id`,
  );
  userId = user.rows[0]!.id;
  const category = await pool.query<{ id: number }>(
    "INSERT INTO categories (user_id, name) VALUES ($1, 'ZZ-Car') RETURNING id",
    [userId],
  );
  categoryId = category.rows[0]!.id;
});

afterAll(async () => {
  await pool.end();
});

function plan(month: string, amountMinor: number, currency = 'UAH') {
  return pool.query(
    `INSERT INTO category_plans (user_id, category_id, period_month, currency, amount_minor)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, categoryId, month, currency, amountMinor],
  );
}

describe('migration 0010 category plans', () => {
  it('keeps one plan per month, category and currency', async () => {
    await plan('2026-12-01', 500000);

    await expect(plan('2026-12-01', 1)).rejects.toMatchObject({ code: '23505' });
    await expect(plan('2026-12-01', 100, 'USD')).resolves.toMatchObject({ rowCount: 1 });
    await expect(plan('2027-01-01', 500000)).resolves.toMatchObject({ rowCount: 1 });
  });

  it.each([
    ['an amount of 0', '2026-12-01', 0],
    ['a negative amount', '2026-12-01', -5],
    ['a month that does not start on day 1', '2026-12-15', 100],
  ])('refuses %s', async (_case, month, amount) => {
    await expect(plan(month, amount)).rejects.toMatchObject({ code: '23514' });
  });

  it('refuses a category of another user', async () => {
    const other = await pool.query<{ id: number }>(
      `INSERT INTO users (name, username, password_hash)
       VALUES ('ZZ-other', 'zz-other', 'ZZ-hash') RETURNING id`,
    );

    await expect(
      pool.query(
        `INSERT INTO category_plans (user_id, category_id, period_month, currency, amount_minor)
         VALUES ($1, $2, '2026-12-01', 'UAH', 100)`,
        [other.rows[0]!.id, categoryId],
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('keeps a category that a plan names', async () => {
    await plan('2026-12-01', 100);

    await expect(
      pool.query('DELETE FROM categories WHERE id = $1', [categoryId]),
    ).rejects.toMatchObject({
      code: '23001',
    });
  });

  it('goes down and up again', async () => {
    await down(pool, 9);
    const { rows } = await pool.query("SELECT to_regclass('category_plans') AS name");
    expect(rows[0].name).toBeNull();

    await migrate(pool, { upTo: 10 });
    await expect(plan('2026-12-01', 100)).resolves.toMatchObject({ rowCount: 1 });
  });
});
