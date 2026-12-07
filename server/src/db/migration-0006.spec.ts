import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
let fileId: number;

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 6 });
  const { rows } = await pool.query<{ id: number }>(
    "INSERT INTO source_files (path, sha256, layout_group) VALUES ('ZZ-2026/ZZ-march.xlsx', 'ZZ-hash', 'L05') RETURNING id",
  );
  fileId = rows[0]!.id;
});

afterAll(async () => {
  await pool.end();
});

async function addCell(extractId: string, item?: number): Promise<void> {
  if (item === undefined) {
    await pool.query(
      "INSERT INTO source_cells (source_file_id, sheet, cell_range, extract_id, kind) VALUES ($1, 'ZZ-sheet', 'G2:I2', $2, 'record')",
      [fileId, extractId],
    );
    return;
  }
  await pool.query(
    "INSERT INTO source_cells (source_file_id, sheet, cell_range, item, extract_id, kind) VALUES ($1, 'ZZ-sheet', 'G2:I2', $2, $3, 'record')",
    [fileId, item, extractId],
  );
}

async function cellColumns(): Promise<string[]> {
  const { rows } = await pool.query<{ column_name: string }>(
    "SELECT column_name FROM information_schema.columns WHERE table_name = 'source_cells'",
  );
  return rows.map((r) => r.column_name);
}

async function cellCount(): Promise<number> {
  const { rows } = await pool.query<{ count: number }>(
    'SELECT count(*) AS count FROM source_cells',
  );
  return rows[0]?.count ?? -1;
}

describe('migration 0006 source cell items', () => {
  it('takes two items of one cell and refuses the same item twice', async () => {
    await addCell('ZZ-item-1', 1);
    await addCell('ZZ-item-2', 2);

    await expect(addCell('ZZ-item-2-again', 2)).rejects.toMatchObject({ code: '23505' });
    expect(await cellCount()).toBe(2);
  });

  it('gives a cell with no item the item 0, so one whole cell still loads once', async () => {
    await addCell('ZZ-whole');

    const { rows } = await pool.query<{ item: number }>('SELECT item FROM source_cells');
    expect(rows).toEqual([{ item: 0 }]);
    await expect(addCell('ZZ-whole-again')).rejects.toMatchObject({ code: '23505' });
  });

  it('refuses a negative item', async () => {
    await expect(addCell('ZZ-negative', -1)).rejects.toMatchObject({ code: '23514' });
  });

  it('goes down to 0005 keeping whole cells and applies again', async () => {
    await addCell('ZZ-whole');

    await down(pool, 5);
    expect(await cellColumns()).not.toContain('item');
    expect(await cellCount()).toBe(1);
    await migrate(pool, { upTo: 6 });
    expect(await cellColumns()).toContain('item');
  });

  it('refuses to go down while one cell holds two items, and keeps them', async () => {
    await addCell('ZZ-item-1', 1);
    await addCell('ZZ-item-2', 2);

    await expect(down(pool, 5)).rejects.toMatchObject({ code: '23505' });
    expect(await cellCount()).toBe(2);
    expect(await cellColumns()).toContain('item');
  });
});
