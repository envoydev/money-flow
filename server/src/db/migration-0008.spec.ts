import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
let userId: number;
let otherUserId: number;

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 8 });
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO users (name, username, password_hash)
     VALUES ('ZZ-user', 'zz-user', 'ZZ-hash'), ('ZZ-other', 'zz-other', 'ZZ-hash') RETURNING id`,
  );
  userId = rows[0]!.id;
  otherUserId = rows[1]!.id;
});

afterAll(async () => {
  await pool.end();
});

async function addCell(owner: number, range = 'B7'): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO unsettled_cells (user_id, file, sheet, cell_range, seen, question)
     VALUES ($1, 'ZZ-2026/ZZ-march.xlsx', 'ZZ-sheet', $2, 'ZZ-seen', 'ZZ-question') RETURNING id`,
    [owner, range],
  );
  return rows[0]!.id;
}

async function addRecord(owner: number, cellId: number | null): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, unsettled_cell_id)
     VALUES ($1, '2026-03-20', '2026-03-16', '2026-04-15', 100, 'UAH', 'spend', $2) RETURNING id`,
    [owner, cellId],
  );
  return rows[0]!.id;
}

async function tables(): Promise<string[]> {
  const { rows } = await pool.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
  );
  return rows.map((r) => r.table_name);
}

describe('migration 0008 workbook check', () => {
  it('lets one record point at a cell and refuses a second record on the same cell', async () => {
    const cell = await addCell(userId);
    await addRecord(userId, cell);

    await expect(addRecord(userId, cell)).rejects.toMatchObject({ code: '23505' });
  });

  it('refuses a record that points at another user cell', async () => {
    const cell = await addCell(otherUserId);

    await expect(addRecord(userId, cell)).rejects.toMatchObject({ code: '23503' });
  });

  it('leaves the cell open and the record user intact when the record goes', async () => {
    const cell = await addCell(userId);
    const record = await addRecord(userId, cell);

    await pool.query('DELETE FROM records WHERE id = $1', [record]);

    const { rows } = await pool.query<{ count: number }>(
      'SELECT count(*)::INT AS count FROM unsettled_cells WHERE id = $1',
      [cell],
    );
    expect(rows[0]!.count).toBe(1);
  });

  it('keeps the user on a record when its cell goes', async () => {
    const cell = await addCell(userId);
    const record = await addRecord(userId, cell);

    await pool.query('DELETE FROM unsettled_cells WHERE id = $1', [cell]);

    const { rows } = await pool.query<{ user_id: number; unsettled_cell_id: number | null }>(
      'SELECT user_id::INT AS user_id, unsettled_cell_id FROM records WHERE id = $1',
      [record],
    );
    expect(rows[0]).toEqual({ user_id: userId, unsettled_cell_id: null });
  });

  it('refuses one cell twice for one user', async () => {
    await addCell(userId, 'C3');

    await expect(addCell(userId, 'C3')).rejects.toMatchObject({ code: '23505' });
  });

  it('refuses a total status outside pass, fail and unverifiable', async () => {
    await expect(
      pool.query(
        `INSERT INTO sheet_totals (user_id, file, sheet, cell, status)
         VALUES ($1, 'ZZ-2026/ZZ-march.xlsx', 'ZZ-sheet', 'B9', 'ZZ-maybe')`,
        [userId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('refuses to go down while a record points at a cell', async () => {
    const cell = await addCell(userId);
    await addRecord(userId, cell);

    await expect(down(pool, 7)).rejects.toMatchObject({ code: 'P0001' });
    expect(await tables()).toContain('unsettled_cells');
  });

  it('goes down to 0007 with no linked record and applies again', async () => {
    await addCell(userId);

    await down(pool, 7);
    expect(await tables()).not.toContain('unsettled_cells');
    expect(await tables()).not.toContain('sheet_totals');

    await migrate(pool, { upTo: 8 });
    expect(await tables()).toContain('unsettled_cells');
  });
});
