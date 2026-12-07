import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { createTestUser } from '../../test/users.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
let alice: number;

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 5 });
  alice = (await createTestUser(pool, 'alice')).id;
});

afterAll(async () => {
  await pool.end();
});

async function archivedAt(): Promise<unknown[]> {
  const { rows } = await pool.query<{ archived_at: unknown }>(
    'SELECT archived_at FROM storages ORDER BY id',
  );
  return rows.map((r) => r.archived_at);
}

async function storageColumns(): Promise<string[]> {
  const { rows } = await pool.query<{ column_name: string }>(
    "SELECT column_name FROM information_schema.columns WHERE table_name = 'storages'",
  );
  return rows.map((r) => r.column_name);
}

describe('migration 0005 storage archive', () => {
  it('leaves a new storage not archived', async () => {
    await pool.query(
      "INSERT INTO storages (user_id, name, kind) VALUES ($1, 'ZZ-bank', 'wallet')",
      [alice],
    );
    expect(await archivedAt()).toEqual([null]);
  });

  it('goes down to 0004 keeping the storages and applies again', async () => {
    await pool.query(
      "INSERT INTO storages (user_id, name, kind) VALUES ($1, 'ZZ-bank', 'wallet')",
      [alice],
    );
    await down(pool, 4);
    expect(await storageColumns()).not.toContain('archived_at');
    expect((await pool.query('SELECT 1 FROM storages')).rowCount).toBe(1);
    await migrate(pool, { upTo: 5 });
    expect(await archivedAt()).toEqual([null]);
  });
});
