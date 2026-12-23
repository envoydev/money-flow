import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 15 });
  await pool.query(
    `WITH owner AS (INSERT INTO users (name, username, password_hash)
                    VALUES ('ZZ-user', 'zz-user', 'ZZ-hash') RETURNING id),
          category AS (INSERT INTO categories (user_id, name) SELECT id, 'ZZ-food' FROM owner)
     INSERT INTO tags (user_id, name) SELECT id, 'ZZ-car' FROM owner`,
  );
});

afterAll(async () => {
  await pool.end();
});

describe.each(['categories', 'tags'] as const)('migration 0016 Ukrainian names of %s', (table) => {
  it('goes up, down and up again, and leaves the names as they were', async () => {
    const before = (await pool.query(`SELECT * FROM ${table}`)).rows;

    await migrate(pool, { upTo: 16 });
    expect((await pool.query(`SELECT name_uk FROM ${table}`)).rows).toEqual([{ name_uk: null }]);
    await pool.query(`UPDATE ${table} SET name_uk = 'ЗЗ-Їжа'`);
    await down(pool, 15);

    expect((await pool.query(`SELECT * FROM ${table}`)).rows).toEqual(before);
    await migrate(pool, { upTo: 16 });
    expect((await pool.query(`SELECT name_uk FROM ${table}`)).rows).toEqual([{ name_uk: null }]);
  });

  it.each(['', ' ', ' ЗЗ', 'ЗЗ ', 'ї'.repeat(61)])(
    'refuses the Ukrainian name %j',
    async (text) => {
      await migrate(pool, { upTo: 16 });

      await expect(pool.query(`UPDATE ${table} SET name_uk = $1`, [text])).rejects.toMatchObject({
        code: '23514',
      });
    },
  );

  it('takes a Ukrainian name of 60 characters', async () => {
    await migrate(pool, { upTo: 16 });

    const { rowCount } = await pool.query(`UPDATE ${table} SET name_uk = $1`, ['ї'.repeat(60)]);
    expect(rowCount).toBe(1);
  });
});
