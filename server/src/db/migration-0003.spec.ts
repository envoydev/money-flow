import { readFile } from 'node:fs/promises';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { createTestUser } from '../../test/users.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
const SEEDED = [
  { code: 'EUR', exponent: 2 },
  { code: 'UAH', exponent: 2 },
  { code: 'USD', exponent: 2 },
];

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 2 });
});

afterAll(async () => {
  await pool.end();
});

async function currencies(): Promise<{ code: string; exponent: number }[]> {
  const { rows } = await pool.query<{ code: string; exponent: number }>(
    'SELECT code, exponent FROM currencies ORDER BY code',
  );
  return rows;
}

describe('migration 0003', () => {
  it('seeds UAH, USD and EUR with exponent 2', async () => {
    await migrate(pool, { upTo: 3 });
    expect(await currencies()).toEqual(SEEDED);
  });

  it('changes nothing when its up file runs a second time', async () => {
    await migrate(pool, { upTo: 3 });
    const sql = await readFile(
      new URL('../../migrations/0003_currencies.up.sql', import.meta.url),
      'utf8',
    );
    await pool.query(sql);
    expect(await currencies()).toEqual(SEEDED);
  });

  it('is removed by its down file and restored by a reapply', async () => {
    await migrate(pool, { upTo: 3 });
    await down(pool, 2);
    expect(await currencies()).toEqual([]);
    await migrate(pool, { upTo: 3 });
    expect(await currencies()).toEqual(SEEDED);
  });

  it('refuses to go down while a record uses one of its codes', async () => {
    await migrate(pool, { upTo: 3 });
    const user = await createTestUser(pool, 'alice');
    await pool.query(
      `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction)
       VALUES ($1, '2026-01-02', '2026-01-02', '2026-01-02', 100, 'USD', 'spend')`,
      [user.id],
    );
    await expect(down(pool, 2)).rejects.toMatchObject({ code: '23001' });
    expect(await currencies()).toEqual(SEEDED);
  });
});
