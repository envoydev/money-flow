import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
let userId: number;

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 10 });
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO users (name, username, password_hash)
     VALUES ('ZZ-user', 'zz-user', 'ZZ-hash') RETURNING id`,
  );
  userId = rows[0]!.id;
});

afterAll(async () => {
  await pool.end();
});

async function addRecord(tag: string | null = null): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction)
     VALUES ($1, '2026-11-20', '2026-11-16', '2026-12-15', -100, 'UAH', 'transfer') RETURNING id`,
    [userId],
  );
  const id = rows[0]!.id;
  if (tag !== null) {
    await pool.query(
      `WITH named AS (INSERT INTO tags (user_id, name) VALUES ($1, $3) RETURNING id)
       INSERT INTO record_tags (user_id, record_id, tag_id) SELECT $1, $2, id FROM named`,
      [userId, id, tag],
    );
  }
  return id;
}

async function addMoveLeg(): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `WITH place AS (INSERT INTO storages (user_id, name, kind) VALUES ($1, 'ZZ-bank', 'bank_account') RETURNING id),
          move AS (INSERT INTO moves (user_id) VALUES ($1) RETURNING id)
     SELECT place.id AS storage_id, move.id AS move_id FROM place, move`,
    [userId],
  );
  const { storage_id, move_id } = rows[0] as unknown as { storage_id: number; move_id: number };
  const leg = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, storage_id, move_id)
     VALUES ($1, '2026-11-20', '2026-11-16', '2026-12-15', -100, 'UAH', 'transfer', $2, $3) RETURNING id`,
    [userId, storage_id, move_id],
  );
  return leg.rows[0]!.id;
}

async function countedOf(id: number): Promise<boolean> {
  const { rows } = await pool.query<{ counted: boolean }>(
    'SELECT counted FROM records WHERE id = $1',
    [id],
  );
  return rows[0]!.counted;
}

describe('migration 0011 record counted', () => {
  it('counts every record but the ones the sheets left out and the legs of a move', async () => {
    const plain = await addRecord();
    const leftOut = await addRecord('Not_Counted');
    const leg = await addMoveLeg();

    await migrate(pool, { upTo: 11 });

    expect([await countedOf(plain), await countedOf(leftOut), await countedOf(leg)]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('counts a record added after it by default', async () => {
    await migrate(pool, { upTo: 11 });

    expect(await countedOf(await addRecord())).toBe(true);
  });

  it('keeps the records on the way down', async () => {
    const id = await addRecord();
    await migrate(pool, { upTo: 11 });

    await down(pool, 10);

    const { rows } = await pool.query('SELECT * FROM records WHERE id = $1', [id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty('counted');
  });
});
