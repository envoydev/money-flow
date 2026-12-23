import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { createTestUser } from '../../test/users.ts';
import { migrate } from '../db/migrate.ts';
import { runTextsTranslate } from './texts-translate.ts';

const pool = createTestPool();
let dir: string;
let alice: number;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'texts-translate-'));
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  alice = (await createTestUser(pool, 'alice')).id;
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  await pool.end();
});

const BREAD = { original: 'ЗЗ-хлеб', uk: 'ЗЗ-хліб' };
const LIGHT = { original: 'ЗЗ-свет ', uk: 'ЗЗ-світло' };

async function run(content: unknown, ...flags: string[]) {
  return runAs('alice', content, ...flags);
}

async function runAs(username: string, content: unknown, ...flags: string[]) {
  const file = join(dir, 'texts.json');
  await writeFile(file, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
  const out: string[] = [];
  const err: string[] = [];
  const code = await runTextsTranslate([username, file, ...flags], {
    pool,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });
  return { code, out, err };
}

async function stored() {
  const { rows } = await pool.query(
    'SELECT user_id, original, uk FROM text_translations ORDER BY original',
  );
  return rows;
}

async function addNote(userId: number, note: string | null): Promise<void> {
  await pool.query(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency,
                          direction, label)
     VALUES ($1, '2026-11-20', '2026-11-16', '2026-12-15', 100, 'UAH', 'spend', $2)`,
    [userId, note],
  );
}

async function addBalance(userId: number, name: string): Promise<void> {
  await pool.query(
    `INSERT INTO balances (user_id, period_start, period_end, kind, label, amount_minor, currency)
     VALUES ($1, '2026-11-16', '2026-12-15', 'pot', $2, 100, 'UAH')`,
    [userId, name],
  );
}

describe('texts:translate', () => {
  it('adds each text byte for byte, and adds nothing the second time', async () => {
    expect(await run([BREAD, LIGHT])).toEqual({
      code: 0,
      out: ['added 2, changed 0, same 0', 'no translation yet: 0 texts'],
      err: [],
    });
    expect(await stored()).toEqual([
      { user_id: alice, ...LIGHT },
      { user_id: alice, ...BREAD },
    ]);

    expect((await run([BREAD, LIGHT])).out[0]).toBe('added 0, changed 0, same 2');
  });

  it('changes a text that has a new translation and keeps one the file leaves out', async () => {
    await run([BREAD, LIGHT]);

    const { out } = await run([{ ...BREAD, uk: 'ЗЗ-хлібина' }]);

    expect(out[0]).toBe('added 0, changed 1, same 0');
    expect(await stored()).toEqual([
      { user_id: alice, ...LIGHT },
      { user_id: alice, original: BREAD.original, uk: 'ЗЗ-хлібина' },
    ]);
  });

  it('says what a load would do and saves nothing in a dry run', async () => {
    await addNote(alice, BREAD.original);

    const { code, out } = await run([BREAD], '--dry-run');

    expect({ code, out }).toEqual({
      code: 0,
      out: ['added 1, changed 0, same 0', 'no translation yet: 0 texts', 'dry run - nothing saved'],
    });
    expect(await stored()).toEqual([]);
  });

  it('counts the different Cyrillic texts of this user that have no translation yet', async () => {
    const bob = (await createTestUser(pool, 'bob')).id;
    await addNote(alice, 'ЗЗ-хлеб');
    await addNote(alice, 'ЗЗ-сыр');
    await addNote(alice, 'ЗЗ-сыр');
    await addNote(alice, 'ZZ-tea');
    await addNote(alice, null);
    await addBalance(alice, 'ЗЗ-отпуск');
    await addNote(bob, 'ЗЗ-чужое');

    expect((await run([BREAD])).out[1]).toBe('no translation yet: 2 texts');
  });

  it('loads for the named user alone', async () => {
    const bob = (await createTestUser(pool, 'bob')).id;

    await runAs(' Bob ', [BREAD]);

    expect(await stored()).toEqual([{ user_id: bob, ...BREAD }]);
  });

  it.each([
    ['no JSON', '{ЗЗ', 'it is not JSON'],
    ['no list', { original: 'ЗЗ-хлеб' }, 'it holds no list of texts'],
    ['an empty list', [], 'it holds no list of texts'],
    ['a row that is no object', [BREAD, 'ЗЗ-хлеб'], 'row 2: it is not an object'],
    [
      'no Ukrainian text',
      [BREAD, { original: 'ЗЗ-сыр' }],
      'row 2: uk is not a text of 1 to 200 characters with no space at an end',
    ],
    [
      'a Ukrainian text that is too long',
      [{ original: 'ЗЗ-хлеб', uk: 'х'.repeat(201) }],
      'row 1: uk is not a text of 1 to 200 characters with no space at an end',
    ],
    [
      'a Ukrainian text with a line break at its end',
      [{ original: 'ЗЗ-хлеб', uk: 'ЗЗ-хліб\n' }],
      'row 1: uk is not a text of 1 to 200 characters with no space at an end',
    ],
    [
      'an empty original',
      [{ original: '', uk: 'ЗЗ-хліб' }],
      'row 1: original is not a text of 1 to 500 characters',
    ],
    [
      'an original given twice',
      [BREAD, LIGHT, { ...BREAD, uk: 'ЗЗ-булка' }],
      'row 3: an earlier row has the same original',
    ],
  ])('refuses a file with %s and saves nothing', async (_what, content, reason) => {
    expect(await run(content)).toEqual({
      code: 1,
      out: [],
      err: [`bad file - ${reason} - nothing saved`],
    });
    expect(await stored()).toEqual([]);
  });

  it('shows no text of the file when the database refuses one', async () => {
    const { code, out, err } = await run([{ original: 'ЗЗ\u0000хлеб', uk: 'ЗЗ-хліб' }]);

    expect({ code, out }).toEqual({ code: 1, out: [] });
    expect(err).toHaveLength(1);
    expect(err[0]).toMatch(/^translating failed: database error \w+ - nothing saved$/);
  });

  it('refuses a user it does not know and arguments it does not know', async () => {
    expect((await runAs('zz-nobody', [BREAD])).err).toEqual(['no user zz-nobody - nothing saved']);
    const { code, err } = await run([BREAD], 'one-more');
    expect(code).toBe(1);
    expect(err[0]).toMatch(/^usage: npm run texts:translate -- /);
  });
});
