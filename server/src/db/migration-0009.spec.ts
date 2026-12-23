import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
let userId: number;

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 8 });
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO users (name, username, password_hash)
     VALUES ('ZZ-user', 'zz-user', 'ZZ-hash') RETURNING id`,
  );
  userId = rows[0]!.id;
});

afterAll(async () => {
  await pool.end();
});

async function nameId(table: 'categories' | 'tags', name: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO ${table} (user_id, name) VALUES ($1, $2) RETURNING id`,
    [userId, name],
  );
  return rows[0]!.id;
}

async function addRecord(
  categoryId: number | null,
  tagIds: readonly number[] = [],
): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, category_id)
     VALUES ($1, '2026-03-20', '2026-03-16', '2026-04-15', 100, 'UAH', 'spend', $2) RETURNING id`,
    [userId, categoryId],
  );
  const recordId = rows[0]!.id;
  for (const tagId of tagIds) {
    await pool.query('INSERT INTO record_tags (user_id, record_id, tag_id) VALUES ($1, $2, $3)', [
      userId,
      recordId,
      tagId,
    ]);
  }
  return recordId;
}

async function names(table: 'categories' | 'tags'): Promise<string[]> {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT name FROM ${table} WHERE user_id = $1 ORDER BY name`,
    [userId],
  );
  return rows.map((row) => row.name);
}

async function tagsOf(recordId: number): Promise<string[]> {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT t.name FROM record_tags AS rt JOIN tags AS t ON t.id = rt.tag_id
      WHERE rt.record_id = $1 ORDER BY t.name`,
    [recordId],
  );
  return rows.map((row) => row.name);
}

async function categoryOf(recordId: number): Promise<string | null> {
  const { rows } = await pool.query<{ name: string | null }>(
    `SELECT c.name FROM records AS r LEFT JOIN categories AS c ON c.id = r.category_id
      WHERE r.id = $1`,
    [recordId],
  );
  return rows[0]?.name ?? null;
}

describe('migration 0009 case-insensitive names', () => {
  it('merges a three-spelling tag group into its most-used spelling, one link per record', async () => {
    const winner = await nameId('tags', 'ZZ-Inv');
    const lower = await nameId('tags', 'zz-inv');
    const upper = await nameId('tags', 'ZZ-INV');
    const onWinner = await addRecord(null, [winner]);
    const onWinnerAndLoser = await addRecord(null, [winner, lower]);
    const onTwoLosers = await addRecord(null, [lower, upper]);

    await migrate(pool);

    expect(await names('tags')).toEqual(['ZZ-Inv']);
    expect(await tagsOf(onWinner)).toEqual(['ZZ-Inv']);
    expect(await tagsOf(onWinnerAndLoser)).toEqual(['ZZ-Inv']);
    expect(await tagsOf(onTwoLosers)).toEqual(['ZZ-Inv']);
  });

  it('merges a Cyrillic case pair', async () => {
    const upper = await nameId('tags', 'ZZ-Ґрант');
    const lower = await nameId('tags', 'zz-ґрант');
    await addRecord(null, [upper]);
    await addRecord(null, [upper]);
    await addRecord(null, [lower]);

    await migrate(pool);

    expect(await names('tags')).toEqual(['ZZ-Ґрант']);
  });

  it('moves the records of a losing category spelling to the winner', async () => {
    const winner = await nameId('categories', 'ZZ-Car');
    const loser = await nameId('categories', 'zz-car');
    await addRecord(winner);
    await addRecord(winner);
    const moved = await addRecord(loser);

    await migrate(pool);

    expect(await names('categories')).toEqual(['ZZ-Car']);
    expect(await categoryOf(moved)).toBe('ZZ-Car');
  });

  it('keeps the sheet category spelling even when another spelling has more records', async () => {
    const typed = await nameId('categories', 'Daily');
    const sheet = await nameId('categories', 'daily');
    await addRecord(typed);
    await addRecord(typed);
    await addRecord(typed);
    await addRecord(sheet);

    await migrate(pool);

    expect(await names('categories')).toEqual(['daily']);
  });

  it('renames a lone sheet category spelling to the sheet spelling', async () => {
    await nameId('categories', 'Daily');

    await migrate(pool);

    expect(await names('categories')).toEqual(['daily']);
  });

  it('refuses a second spelling of a name after the merge', async () => {
    await nameId('tags', 'ZZ-Inv');

    await migrate(pool);

    await expect(nameId('tags', 'zz-INV')).rejects.toMatchObject({ code: '23505' });
    await expect(nameId('categories', 'ZZ-Car')).resolves.toBeGreaterThan(0);
    await expect(nameId('categories', 'zz-car')).rejects.toMatchObject({ code: '23505' });
  });

  it('goes down and up again', async () => {
    await nameId('tags', 'ZZ-Inv');
    await migrate(pool);

    await down(pool, 8);
    await nameId('tags', 'zz-inv');
    await pool.query('DELETE FROM tags WHERE name = $1', ['zz-inv']);
    await migrate(pool);

    expect(await names('tags')).toEqual(['ZZ-Inv']);
  });
});
