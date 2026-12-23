import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { createTestUser } from '../../test/users.ts';
import { inTransaction } from '../db/transaction.ts';
import { migrate } from '../db/migrate.ts';
import { translateKnownWordings } from './known-wordings.ts';
import { saveTexts } from './repository.ts';

const pool = createTestPool();
let alice: number;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  alice = (await createTestUser(pool, 'alice')).id;
});

afterAll(async () => {
  await pool.end();
});

async function known(original: string, uk: string, userId = alice): Promise<void> {
  await inTransaction(pool, (client) => saveTexts(client, userId, [{ original, uk }]));
}

async function addNote(note: string, userId = alice): Promise<void> {
  await pool.query(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency,
                          direction, label)
     VALUES ($1, '2026-11-20', '2026-11-16', '2026-12-15', 100, 'UAH', 'spend', $2)`,
    [userId, note],
  );
}

const translate = () => inTransaction(pool, (client) => translateKnownWordings(client, alice));

async function ukOf(original: string): Promise<string | undefined> {
  const { rows } = await pool.query<{ uk: string }>(
    'SELECT uk FROM text_translations WHERE user_id = $1 AND original = $2',
    [alice, original],
  );
  return rows[0]?.uk;
}

describe('translateKnownWordings', () => {
  it('gives a known wording its Ukrainian text with the numbers of the new text', async () => {
    await known('ЗЗ-хлеб 2 шт 30', 'ЗЗ-хліб 2 шт 30');
    await addNote('ЗЗ-хлеб 5 шт 41');

    expect(await translate()).toEqual({ translated: 1, untranslated: 0 });
    expect(await ukOf('ЗЗ-хлеб 5 шт 41')).toBe('ЗЗ-хліб 5 шт 41');
  });

  it('finds nothing to do the second time', async () => {
    await known('ЗЗ-хлеб 2', 'ЗЗ-хліб 2');
    await addNote('ЗЗ-хлеб 5');
    await translate();

    expect(await translate()).toEqual({ translated: 0, untranslated: 0 });
  });

  it.each([
    ['whose numbers changed places', [['ЗЗ-хлеб 2 шт 30', 'ЗЗ-хліб 30 за 2 шт']]],
    ['that lost a number', [['ЗЗ-хлеб 2 шт 30', 'ЗЗ-хліб 2 шт']]],
    [
      'that has two different translations',
      [
        ['ЗЗ-хлеб 2 шт 30', 'ЗЗ-хліб 2 шт 30'],
        ['ЗЗ-хлеб 3 шт 30', 'ЗЗ-булка 3 шт 30'],
      ],
    ],
    ['with other words', [['ЗЗ-сыр 2 шт 30', 'ЗЗ-сир 2 шт 30']]],
  ])('leaves a text new when its only wording is one %s', async (_what, pairs) => {
    for (const [original, uk] of pairs) await known(original!, uk!);
    await addNote('ЗЗ-хлеб 5 шт 41');

    expect(await translate()).toEqual({ translated: 0, untranslated: 1 });
    expect(await ukOf('ЗЗ-хлеб 5 шт 41')).toBeUndefined();
  });

  it('never uses or translates a text of another user', async () => {
    const bob = (await createTestUser(pool, 'bob')).id;
    await known('ЗЗ-хлеб 2', 'ЗЗ-хліб 2', bob);
    await addNote('ЗЗ-хлеб 5');
    await addNote('ЗЗ-хлеб 7', bob);

    expect(await translate()).toEqual({ translated: 0, untranslated: 1 });
  });

  it('leaves out a text that holds the sign that stands for a number', async () => {
    await known('ЗЗ-хлеб 2', 'ЗЗ-хліб 2');
    await addNote('ЗЗ-хлеб #');

    expect(await translate()).toEqual({ translated: 0, untranslated: 1 });
  });

  it('counts as new a text whose translation would be too long, and adds the others', async () => {
    const long = 'х'.repeat(190);
    await known(`ЗЗ-хлеб 2`, `ЗЗ-${long} 2`);
    await addNote('ЗЗ-хлеб 34567');
    await addNote('ЗЗ-хлеб 3456789');

    expect(await translate()).toEqual({ translated: 1, untranslated: 1 });
    expect(await ukOf('ЗЗ-хлеб 34567')).toHaveLength(199);
  });
});
