import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, tableNames } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 1 });
});

afterAll(async () => {
  await pool.end();
});

async function userColumns(): Promise<string[]> {
  const { rows } = await pool.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'users' ORDER BY column_name`,
  );
  return rows.map((row) => row.column_name);
}

describe('migration 0002', () => {
  it('adds sessions, users.username and users.password_hash', async () => {
    await migrate(pool, { upTo: 2 });
    expect(await tableNames(pool)).toContain('sessions');
    expect(await userColumns()).toEqual(expect.arrayContaining(['password_hash', 'username']));
  });

  it('changes nothing on a rerun', async () => {
    await migrate(pool, { upTo: 2 });
    const before = await userColumns();
    await migrate(pool, { upTo: 2 });
    expect(await userColumns()).toEqual(before);
  });

  it('is removed by its down file and restored by a reapply', async () => {
    await migrate(pool, { upTo: 2 });
    await down(pool, 1);
    expect(await tableNames(pool)).not.toContain('sessions');
    expect(await userColumns()).not.toContain('username');
    await migrate(pool, { upTo: 2 });
    expect(await tableNames(pool)).toContain('sessions');
    expect(await userColumns()).toContain('password_hash');
  });

  it('refuses a username outside the allowed pattern', async () => {
    await migrate(pool, { upTo: 2 });
    await expect(
      pool.query(
        "INSERT INTO users (name, username, password_hash) VALUES ('ZZ', 'Bad Name!', 'x')",
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
