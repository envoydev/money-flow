import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
let user: number;
let bank: number;

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 21 });
  user = await addUser('zz-alice');
  bank = await addStorage(user, 'ZZ-bank');
});

afterAll(async () => {
  await pool.end();
});

async function idOf(sql: string, values: unknown[]): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(`${sql} RETURNING id`, values);
  return rows[0]!.id;
}

function addUser(name: string): Promise<number> {
  return idOf(`INSERT INTO users (name, username, password_hash) VALUES ($1, $1, 'ZZ-hash')`, [
    name,
  ]);
}

function addStorage(userId: number, name: string): Promise<number> {
  return idOf(`INSERT INTO storages (user_id, name, kind) VALUES ($1, $2, 'bank_account')`, [
    userId,
    name,
  ]);
}

function addSpend(storageId: number | null): Promise<number> {
  return idOf(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, storage_id)
     VALUES ($1, '2026-11-20', '2026-11-16', '2026-12-15', 100, 'UAH', 'spend', $2)`,
    [user, storageId],
  );
}

function setBasis(recordId: number, basis: string | null) {
  return pool.query('UPDATE records SET storage_basis = $2 WHERE id = $1', [recordId, basis]);
}

function setKey(storageId: number, key: string) {
  return pool.query('UPDATE storages SET bank_key = $2 WHERE id = $1', [storageId, key]);
}

describe('migration 0022 who named the account of a record', () => {
  it('says nothing about the records that were there before', async () => {
    const id = await addSpend(bank);

    await migrate(pool, { upTo: 22 });

    const { rows } = await pool.query('SELECT id, storage_id, storage_basis FROM records');
    expect(rows).toEqual([{ id, storage_id: bank, storage_basis: null }]);
  });

  it('refuses a named account that is not there, and a cleared one that is', async () => {
    await migrate(pool, { upTo: 22 });
    const paid = await addSpend(bank);
    const unpaid = await addSpend(null);

    for (const basis of ['bank', 'guess', 'chosen']) {
      await expect(setBasis(unpaid, basis)).rejects.toMatchObject({ code: '23514' });
      await setBasis(paid, basis);
    }
    await expect(setBasis(paid, 'cleared')).rejects.toMatchObject({ code: '23514' });
    await setBasis(unpaid, 'cleared');
    await expect(setBasis(paid, 'other')).rejects.toMatchObject({ code: '23514' });
  });

  it('gives one account of a user to one bank account', async () => {
    await migrate(pool, { upTo: 22 });
    await setKey(bank, 'zz-card');

    await expect(setKey(await addStorage(user, 'ZZ-other'), 'zz-card')).rejects.toMatchObject({
      code: '23505',
    });
    await setKey(await addStorage(await addUser('zz-bob'), 'ZZ-bank'), 'zz-card');
  });

  it('takes the filled-in accounts away on the way down, so no older balance counts them', async () => {
    await migrate(pool, { upTo: 22 });
    const own = await addSpend(bank);
    for (const basis of ['bank', 'guess', 'chosen']) await setBasis(await addSpend(bank), basis);

    await down(pool, 21);

    const { rows } = await pool.query('SELECT id FROM records WHERE storage_id IS NOT NULL');
    expect(rows).toEqual([{ id: own }]);
    expect((await pool.query('SELECT * FROM records')).rows).toHaveLength(4);
    await migrate(pool, { upTo: 22 });
    expect((await pool.query('SELECT DISTINCT storage_basis FROM records')).rows).toEqual([
      { storage_basis: null },
    ]);
  });
});
