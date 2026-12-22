import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
let userId: number;

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 11 });
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO users (name, username, password_hash)
     VALUES ('ZZ-user', 'zz-user', 'ZZ-hash') RETURNING id`,
  );
  userId = rows[0]!.id;
});

afterAll(async () => {
  await pool.end();
});

async function addRecord(direction: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction)
     VALUES ($1, '2026-11-20', '2026-11-16', '2026-12-15', 100, 'UAH', $2) RETURNING id`,
    [userId, direction],
  );
  return rows[0]!.id;
}

async function everyRecord(): Promise<unknown[]> {
  return (await pool.query('SELECT * FROM records ORDER BY id')).rows;
}

describe('migration 0012 record paid', () => {
  it('leaves every record as it was after up and down, and runs again', async () => {
    await addRecord('planned');
    await addRecord('spend');
    const before = await everyRecord();

    await migrate(pool, { upTo: 12 });
    expect(await everyRecord()).toMatchObject([{ paid_on: null }, { paid_on: null }]);
    await down(pool, 11);

    expect(await everyRecord()).toEqual(before);
    await migrate(pool, { upTo: 12 });
    expect(await everyRecord()).toHaveLength(2);
  });

  it('refuses a paid day on a row that is not a spend', async () => {
    const id = await addRecord('planned');
    await migrate(pool, { upTo: 12 });

    await expect(
      pool.query(`UPDATE records SET paid_on = '2026-11-21' WHERE id = $1`, [id]),
    ).rejects.toMatchObject({ constraint: 'records_paid_check' });
  });

  it('takes a bill paid from an account back to planned on the way down', async () => {
    const id = await addRecord('planned');
    await migrate(pool, { upTo: 12 });
    await pool.query(
      `WITH place AS (INSERT INTO storages (user_id, name, kind) VALUES ($1, 'ZZ-bank', 'bank_account') RETURNING id)
       UPDATE records SET direction = 'spend', paid_on = '2026-11-21', storage_id = (SELECT id FROM place) WHERE id = $2`,
      [userId, id],
    );

    await down(pool, 11);

    expect(await everyRecord()).toMatchObject([{ id, direction: 'planned', storage_id: null }]);
  });
});
