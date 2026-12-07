import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, tableNames } from '../../test/db.ts';
import { createTestUser } from '../../test/users.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
let alice: number;
let bob: number;

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 4 });
  alice = (await createTestUser(pool, 'alice')).id;
  bob = (await createTestUser(pool, 'bob')).id;
});

afterAll(async () => {
  await pool.end();
});

async function storage(userId: number, name = 'ZZ-bank'): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    "INSERT INTO storages (user_id, name, kind) VALUES ($1, $2, 'bank_account') RETURNING id",
    [userId, name],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('storage insert returned no id');
  return id;
}

async function move(userId: number): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    'INSERT INTO moves (user_id) VALUES ($1) RETURNING id',
    [userId],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('move insert returned no id');
  return id;
}

function insertRecord(
  userId: number,
  fields: { direction: string; storageId?: number; moveId?: number; amount?: number },
) {
  return pool.query(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, storage_id, move_id)
     VALUES ($1, '2026-03-01', '2026-03-01', '2026-03-01', $2, 'UAH', $3, $4, $5)`,
    [
      userId,
      fields.amount ?? 100,
      fields.direction,
      fields.storageId ?? null,
      fields.moveId ?? null,
    ],
  );
}

async function count(table: string): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::bigint AS n FROM ${table}`);
  return rows[0]?.n ?? -1;
}

describe('migration 0004', () => {
  it('links a record to a storage of the same user', async () => {
    const bank = await storage(alice);
    await insertRecord(alice, { direction: 'spend', storageId: bank });
    expect(await count('records')).toBe(1);
  });

  it("rejects a record that names another user's storage", async () => {
    const bobsBank = await storage(bob);
    await expect(
      insertRecord(alice, { direction: 'spend', storageId: bobsBank }),
    ).rejects.toMatchObject({
      code: '23503',
      constraint: 'records_storage_fkey',
    });
  });

  it('rejects a storage on a planned record', async () => {
    const bank = await storage(alice);
    await expect(
      insertRecord(alice, { direction: 'planned', storageId: bank }),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'records_storage_direction_check',
    });
  });

  it('rejects a move-linked record that is not a transfer', async () => {
    const bank = await storage(alice);
    const moveId = await move(alice);
    await expect(
      insertRecord(alice, { direction: 'spend', storageId: bank, moveId }),
    ).rejects.toMatchObject({ code: '23514', constraint: 'records_move_check' });
  });

  it('keeps storage names unique per user only', async () => {
    await storage(alice, 'ZZ-vault');
    await expect(storage(alice, 'ZZ-vault')).rejects.toMatchObject({ code: '23505' });
    await expect(storage(bob, 'ZZ-vault')).resolves.toBeTypeOf('number');
  });

  it('deletes both legs when their move is deleted', async () => {
    const bank = await storage(alice, 'ZZ-bank');
    const vault = await storage(alice, 'ZZ-vault');
    const moveId = await move(alice);
    await insertRecord(alice, { direction: 'transfer', storageId: bank, moveId, amount: -100 });
    await insertRecord(alice, { direction: 'transfer', storageId: vault, moveId, amount: 100 });
    await pool.query('DELETE FROM moves WHERE id = $1', [moveId]);
    expect(await count('records')).toBe(0);
  });

  it('refuses to delete a storage that a record names', async () => {
    const bank = await storage(alice);
    await insertRecord(alice, { direction: 'income', storageId: bank });
    await expect(pool.query('DELETE FROM storages WHERE id = $1', [bank])).rejects.toMatchObject({
      code: '23001',
      constraint: 'records_storage_fkey',
    });
  });

  it('deletes opening amounts with their storage', async () => {
    const bank = await storage(alice);
    await pool.query(
      "INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor) VALUES ($1, $2, 'UAH', 500)",
      [alice, bank],
    );
    await pool.query('DELETE FROM storages WHERE id = $1', [bank]);
    expect(await count('storage_openings')).toBe(0);
  });

  it('goes down to 0003 keeping the older rows and applies again', async () => {
    await insertRecord(alice, { direction: 'spend' });
    await down(pool, 3);
    expect(await tableNames(pool)).not.toContain('storages');
    expect(await count('records')).toBe(1);
    expect(await count('users')).toBe(2);
    await migrate(pool, { upTo: 4 });
    expect(await tableNames(pool)).toEqual(
      expect.arrayContaining(['moves', 'storage_openings', 'storages']),
    );
    expect(await count('records')).toBe(1);
  });
});
