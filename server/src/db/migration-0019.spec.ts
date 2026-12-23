import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
let userId: number;

async function addUser(name: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO users (name, username, password_hash) VALUES ($1, $2, 'ZZ-hash') RETURNING id`,
    [name, name.toLowerCase()],
  );
  return rows[0]!.id;
}

function addText(original: string, uk: string, owner = userId) {
  return pool.query('INSERT INTO text_translations (user_id, original, uk) VALUES ($1, $2, $3)', [
    owner,
    original,
    uk,
  ]);
}

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 18 });
  userId = await addUser('ZZ-user');
});

afterAll(async () => {
  await pool.end();
});

describe('migration 0019 text translations', () => {
  it('goes up, down and up again, and leaves the records and balances as they were', async () => {
    await pool.query(
      `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency,
                            direction, label)
       VALUES ($1, '2026-11-20', '2026-11-16', '2026-12-15', 4200, 'UAH', 'spend', 'ЗЗ-хлеб')`,
      [userId],
    );
    await pool.query(
      `INSERT INTO balances (user_id, period_start, period_end, kind, label, amount_minor, currency)
       VALUES ($1, '2026-11-16', '2026-12-15', 'pot', 'ЗЗ-банка', 900, 'UAH')`,
      [userId],
    );
    const stored = async () => [
      (await pool.query('SELECT * FROM records')).rows,
      (await pool.query('SELECT * FROM balances')).rows,
    ];
    const before = await stored();

    await migrate(pool, { upTo: 19 });
    await addText('ЗЗ-хлеб', 'ЗЗ-хліб');
    await down(pool, 18);

    expect(await stored()).toEqual(before);
    await migrate(pool, { upTo: 19 });
    expect((await pool.query('SELECT * FROM text_translations')).rows).toEqual([]);
  });

  it('keeps one Ukrainian text for each user and original text', async () => {
    await migrate(pool, { upTo: 19 });
    const other = await addUser('ZZ-other');
    await addText('ЗЗ-хлеб', 'ЗЗ-хліб');

    await expect(addText('ЗЗ-хлеб', 'ЗЗ-булка')).rejects.toMatchObject({ code: '23505' });
    await addText('ЗЗ-хлеб', 'ЗЗ-булка', other);
    await addText('ЗЗ-хлеб ', 'ЗЗ-хліб');
  });

  it.each([
    ['no original', '', 'ЗЗ-хліб'],
    ['an original of 501 characters', 'х'.repeat(501), 'ЗЗ-хліб'],
    ['no Ukrainian text', 'ЗЗ-хлеб', ''],
    ['a Ukrainian text with a space at the end', 'ЗЗ-хлеб', 'ЗЗ-хліб '],
    ['a Ukrainian text of 201 characters', 'ЗЗ-хлеб', 'х'.repeat(201)],
  ])('refuses %s', async (_what, original, uk) => {
    await migrate(pool, { upTo: 19 });

    await expect(addText(original, uk)).rejects.toMatchObject({ code: '23514' });
  });

  it('takes the longest texts it allows', async () => {
    await migrate(pool, { upTo: 19 });

    await addText('х'.repeat(500), 'х'.repeat(200));

    expect((await pool.query('SELECT 1 FROM text_translations')).rows).toHaveLength(1);
  });
});
