import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 22 });
  await pool.query(`
    INSERT INTO users (name, username, password_hash) VALUES ('ZZ-user', 'zz-user', 'ZZ-hash');
    INSERT INTO storages (user_id, name, kind) VALUES (1, 'ZZ-card', 'bank_account');
    INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor) VALUES (1, 1, 'UAH', 700);
  `);
});

afterAll(async () => {
  await pool.end();
});

function addOpening(amount: number, asOf: string | null, fromBank: boolean) {
  return pool.query(
    `INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor, as_of, from_bank)
     VALUES (1, 1, 'USD', $1, $2, $3)`,
    [amount, asOf, fromBank],
  );
}

describe('migration 0023 the day of a start amount', () => {
  it('keeps a start amount that was there before, with no day', async () => {
    await migrate(pool, { upTo: 23 });

    const { rows } = await pool.query(
      'SELECT amount_minor, as_of, from_bank FROM storage_openings',
    );
    expect(rows).toEqual([{ amount_minor: 700, as_of: null, from_bank: false }]);
  });

  it('refuses 0 and a bank amount that have no day', async () => {
    await migrate(pool, { upTo: 23 });

    await expect(addOpening(0, null, false)).rejects.toMatchObject({ code: '23514' });
    await expect(addOpening(500, null, true)).rejects.toMatchObject({ code: '23514' });
  });

  it.each([[true], [false]])('takes 0 with a day, from the bank: %s', async (fromBank) => {
    await migrate(pool, { upTo: 23 });

    await expect(addOpening(0, '2026-03-10', fromBank)).resolves.toMatchObject({ rowCount: 1 });
  });

  it('drops only the dated amounts on the way down, and goes up again', async () => {
    await migrate(pool, { upTo: 23 });
    await addOpening(500, '2026-03-10', true);

    await down(pool, 22);
    const { rows } = await pool.query('SELECT * FROM storage_openings');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ currency: 'UAH', amount_minor: 700 });
    expect(rows[0]).not.toHaveProperty('as_of');
    await expect(pool.query('UPDATE storage_openings SET amount_minor = 0')).rejects.toMatchObject({
      code: '23514',
    });

    await migrate(pool, { upTo: 23 });
    expect((await pool.query('SELECT as_of FROM storage_openings')).rows).toEqual([
      { as_of: null },
    ]);
  });
});
