import { readdirSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { appliedVersions, createTestPool, resetDatabase, tableNames } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const LEDGER_TABLES = [
  'balances',
  'categories',
  'currencies',
  'record_flags',
  'record_tags',
  'records',
  'source_cells',
  'source_files',
  'tags',
  'users',
];

const UP_FILES = readdirSync(new URL('../../migrations/', import.meta.url)).filter((name) =>
  name.endsWith('.up.sql'),
);

const pool = createTestPool();

beforeEach(async () => {
  await resetDatabase(pool);
});

afterAll(async () => {
  await pool.end();
});

async function seedUsers(): Promise<{ a: number; b: number }> {
  const { rows } = await pool.query<{ id: number }>(
    "INSERT INTO users (name) VALUES ('ZZ-a'), ('ZZ-b') RETURNING id",
  );
  const [a, b] = rows;
  if (!a || !b) throw new Error('seed failed');
  await pool.query("INSERT INTO currencies (code, exponent) VALUES ('UAH', 2)");
  return { a: a.id, b: b.id };
}

describe('migrate 0001', () => {
  it('creates the 10 ledger tables and records version 1', async () => {
    await migrate(pool, { upTo: 1 });
    expect(await tableNames(pool)).toEqual(LEDGER_TABLES);
    expect(await appliedVersions(pool)).toEqual([1]);
  });

  it('changes nothing on a rerun', async () => {
    await migrate(pool, { upTo: 1 });
    await migrate(pool, { upTo: 1 });
    expect(await tableNames(pool)).toEqual(LEDGER_TABLES);
    expect(await appliedVersions(pool)).toEqual([1]);
  });

  it('rolls back through the down file and applies again', async () => {
    await migrate(pool, { upTo: 1 });
    await down(pool, 0);
    expect(await tableNames(pool)).toEqual([]);
    expect(await appliedVersions(pool)).toEqual([]);
    await migrate(pool, { upTo: 1 });
    expect(await tableNames(pool)).toEqual(LEDGER_TABLES);
  });

  it('applies every up file when no target is given', async () => {
    await migrate(pool);
    expect(await appliedVersions(pool)).toHaveLength(UP_FILES.length);
  });

  it('serializes two migrations started together under the advisory lock', async () => {
    await Promise.all([migrate(pool), migrate(pool)]);
    expect(await appliedVersions(pool)).toHaveLength(UP_FILES.length);
  });

  it('rejects a record whose category belongs to another user', async () => {
    await migrate(pool, { upTo: 1 });
    const { a, b } = await seedUsers();
    const { rows } = await pool.query<{ id: number }>(
      "INSERT INTO categories (user_id, name) VALUES ($1, 'ZZ-cat') RETURNING id",
      [b],
    );
    await expect(
      pool.query(
        `INSERT INTO records (user_id, period_start, period_end, amount_minor, currency, direction, category_id)
         VALUES ($1, '2026-01-01', '2026-01-31', 100, 'UAH', 'spend', $2)`,
        [a, rows[0]?.id],
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('rejects a record whose period starts after it ends', async () => {
    await migrate(pool, { upTo: 1 });
    const { a } = await seedUsers();
    await expect(
      pool.query(
        `INSERT INTO records (user_id, period_start, period_end, amount_minor, currency, direction)
         VALUES ($1, '2026-02-01', '2026-01-31', 100, 'UAH', 'spend')`,
        [a],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('keeps the source GLOB set for cell_range', async () => {
    await migrate(pool, { upTo: 1 });
    const { rows } = await pool.query<{ id: number }>(
      "INSERT INTO source_files (path, sha256, layout_group) VALUES ('ZZ-file', 'ZZ', 'L01') RETURNING id",
    );
    const fileId = rows[0]?.id;
    await pool.query(
      `INSERT INTO source_cells (source_file_id, sheet, cell_range, extract_id, kind)
       VALUES ($1, 'ZZ-sheet', 'A$1', 'ZZ-1', 'record')`,
      [fileId],
    );
    await expect(
      pool.query(
        `INSERT INTO source_cells (source_file_id, sheet, cell_range, extract_id, kind)
         VALUES ($1, 'ZZ-sheet', '1A', 'ZZ-2', 'record')`,
        [fileId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
