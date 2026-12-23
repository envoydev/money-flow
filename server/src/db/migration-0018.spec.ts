import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
let userId: number;

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 17 });
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO users (name, username, password_hash)
     VALUES ('ZZ-user', 'zz-user', 'ZZ-hash') RETURNING id`,
  );
  userId = rows[0]!.id;
});

afterAll(async () => {
  await pool.end();
});

async function addRecord(counted: boolean): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, counted)
     VALUES ($1, '2026-11-20', '2026-11-16', '2026-12-15', 100, 'UAH', 'spend', $2) RETURNING id`,
    [userId, counted],
  );
  return rows[0]!.id;
}

describe('migration 0018 money that came back', () => {
  it('marks no record that was there before, counted or not', async () => {
    await addRecord(true);
    await addRecord(false);

    await migrate(pool, { upTo: 18 });

    const { rows } = await pool.query('SELECT counted, came_back FROM records ORDER BY id');
    expect(rows).toEqual([
      { counted: true, came_back: false },
      { counted: false, came_back: false },
    ]);
  });

  it('refuses a record that came back and still counts in the totals', async () => {
    await migrate(pool, { upTo: 18 });
    const id = await addRecord(true);

    await expect(
      pool.query('UPDATE records SET came_back = TRUE WHERE id = $1', [id]),
    ).rejects.toMatchObject({ code: '23514' });
    await pool.query('UPDATE records SET came_back = TRUE, counted = FALSE WHERE id = $1', [id]);
  });

  it('keeps the records and what counts on the way down', async () => {
    await migrate(pool, { upTo: 18 });
    const id = await addRecord(false);
    await pool.query('UPDATE records SET came_back = TRUE WHERE id = $1', [id]);

    await down(pool, 17);

    const { rows } = await pool.query('SELECT * FROM records WHERE id = $1', [id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ counted: false });
    expect(rows[0]).not.toHaveProperty('came_back');
  });
});
