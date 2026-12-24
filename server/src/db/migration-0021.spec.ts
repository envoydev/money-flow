import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
let alice: number;
let bob: number;

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 20 });
  alice = await addUser('zz-alice');
  bob = await addUser('zz-bob');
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

function addSaving(userId: number): Promise<number> {
  return idOf(`INSERT INTO categories (user_id, name) VALUES ($1, 'savings:ZZ')`, [userId]);
}

function addRecord(direction: string): Promise<number> {
  return idOf(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction)
     VALUES ($1, '2026-11-20', '2026-11-16', '2026-12-15', 100, 'UAH', $2)`,
    [alice, direction],
  );
}

function payFrom(recordId: number, savingId: number) {
  return pool.query('UPDATE records SET saving_id = $2 WHERE id = $1', [recordId, savingId]);
}

describe('migration 0021 the saving a spend was paid from', () => {
  it('names no saving on a record that was there before', async () => {
    await addRecord('spend');

    await migrate(pool, { upTo: 21 });

    expect((await pool.query('SELECT saving_id FROM records')).rows).toEqual([{ saving_id: null }]);
  });

  it('refuses a saving on anything but a spend, and beside an account', async () => {
    await migrate(pool, { upTo: 21 });
    const saving = await addSaving(alice);
    const spend = await addRecord('spend');
    const bank = await idOf(
      `INSERT INTO storages (user_id, name, kind) VALUES ($1, 'ZZ-bank', 'bank_account')`,
      [alice],
    );

    for (const direction of ['income', 'planned', 'transfer', 'carry_over']) {
      await expect(payFrom(await addRecord(direction), saving)).rejects.toMatchObject({
        code: '23514',
      });
    }
    await payFrom(spend, saving);
    await expect(
      pool.query('UPDATE records SET storage_id = $2 WHERE id = $1', [spend, bank]),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it("refuses another user's saving, and the delete of a saving that paid a record", async () => {
    await migrate(pool, { upTo: 21 });
    const spend = await addRecord('spend');
    const own = await addSaving(alice);

    await expect(payFrom(spend, await addSaving(bob))).rejects.toMatchObject({ code: '23503' });
    await payFrom(spend, own);
    await expect(pool.query('DELETE FROM categories WHERE id = $1', [own])).rejects.toMatchObject({
      constraint: 'records_saving_fkey',
    });
  });

  it('keeps the records on the way down, and goes up again', async () => {
    await migrate(pool, { upTo: 21 });
    const spend = await addRecord('spend');
    await payFrom(spend, await addSaving(alice));

    await down(pool, 20);
    const { rows } = await pool.query('SELECT * FROM records');
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty('saving_id');

    await migrate(pool, { upTo: 21 });
    expect((await pool.query('SELECT saving_id FROM records')).rows).toEqual([{ saving_id: null }]);
  });
});
