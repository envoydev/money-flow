import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { createTestUser } from '../../test/users.ts';
import { migrate } from '../db/migrate.ts';
import { runBankAdd } from './bank-add.ts';

const pool = createTestPool();
let dir: string;
let alice: number;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'bank-add-'));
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

function aRow(change: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    bankRef: 'zz-1',
    day: '2025-03-10',
    amountMinor: 4321,
    currency: 'UAH',
    direction: 'spend',
    note: 'ZZ-shop',
    labels: ['ZZ-Food', 'ZZ-Kin'],
    ...change,
  };
}

async function run(content: unknown, ...flags: string[]) {
  return runAs('alice', content, ...flags);
}

async function runAs(username: string, content: unknown, ...flags: string[]) {
  const file = join(dir, 'to-add.json');
  await writeFile(file, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
  const out: string[] = [];
  const err: string[] = [];
  const code = await runBankAdd([username, file, ...flags], {
    pool,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });
  return { code, out, err, text: [...out, ...err].join('\n') };
}

async function stored() {
  const { rows } = await pool.query(
    `SELECT r.user_id, r.bank_ref, r.occurred_on, r.period_start, r.amount_minor, r.currency, r.direction,
            r.label, r.counted, r.source_cell_id, c.name AS category,
            array(SELECT t.name FROM record_tags AS rt JOIN tags AS t ON t.id = rt.tag_id
                   WHERE rt.record_id = r.id ORDER BY t.name) AS labels
       FROM records AS r LEFT JOIN categories AS c ON c.id = r.category_id
      ORDER BY r.id`,
  );
  return rows;
}

async function typeInApp(amountMinor: number, day: string, currency = 'UAH'): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction)
     VALUES ($1, $2, '2025-03-01', '2025-03-31', $3, $4, 'spend') RETURNING id`,
    [alice, day, amountMinor, currency],
  );
  return rows[0]?.id ?? -1;
}

describe('bank:add', () => {
  it('adds each purchase with its labels in its period', async () => {
    const { code, out, err } = await run([
      aRow(),
      aRow({ bankRef: 'zz-2', day: '2025-04-02', note: null, labels: ['zz-food'] }),
    ]);

    expect({ code, out, err }).toEqual({
      code: 0,
      out: ['added 2, already there 0, may be typed in the app 0'],
      err: [],
    });
    expect(await stored()).toEqual([
      {
        user_id: alice,
        bank_ref: 'zz-1',
        occurred_on: '2025-03-10',
        period_start: '2025-02-16',
        amount_minor: 4321,
        currency: 'UAH',
        direction: 'spend',
        label: 'ZZ-shop',
        counted: true,
        source_cell_id: null,
        category: 'daily',
        labels: ['ZZ-Food', 'ZZ-Kin'],
      },
      expect.objectContaining({
        bank_ref: 'zz-2',
        period_start: '2025-03-16',
        label: null,
        labels: ['ZZ-Food'],
      }),
    ]);
  });

  it('adds nothing on a second run', async () => {
    const rows = [aRow(), aRow({ bankRef: 'zz-2' })];
    await run(rows);

    const { code, out } = await run(rows);

    expect(code).toBe(0);
    expect(out).toEqual(['added 0, already there 2, may be typed in the app 0']);
    expect(await stored()).toHaveLength(2);
  });

  it('saves nothing in a dry run and says what it would add', async () => {
    const { code, out } = await run([aRow()], '--dry-run');

    expect(code).toBe(0);
    expect(out).toEqual([
      'added 1, already there 0, may be typed in the app 0',
      'dry run - nothing saved',
    ]);
    expect(await stored()).toEqual([]);
  });

  it('adds one payment once when two runs start together', async () => {
    const results = await Promise.all([run([aRow()]), run([aRow()])]);

    expect(results.map(({ code }) => code).toSorted()).toContain(0);
    expect(await stored()).toHaveLength(1);
  });

  it('adds an income with no category', async () => {
    await run([aRow({ direction: 'income', labels: ['Income'] })]);

    expect(await stored()).toEqual([
      expect.objectContaining({ direction: 'income', category: null, labels: ['Income'] }),
    ]);
  });

  it('keeps the same payment id apart for two users', async () => {
    await createTestUser(pool, 'bob');
    await run([aRow()]);

    expect((await runAs('bob', [aRow()])).code).toBe(0);
    expect(await stored()).toHaveLength(2);
  });

  it('leaves out a purchase that the user may have typed in the app and names that record', async () => {
    const typed = await typeInApp(10_100, '2025-03-08');
    const bank = [aRow({ amountMinor: 10_040 })];

    const dry = await run(bank, '--dry-run');
    const real = await run(bank);

    for (const { code, out, err } of [dry, real]) {
      expect(code).toBe(0);
      expect(out[0]).toBe('added 0, already there 0, may be typed in the app 1');
      expect(err).toEqual([
        `row 1 may be record ${typed}, look at it in the app; --keep-both adds the row too`,
      ]);
    }
    expect(await stored()).toHaveLength(1);

    expect((await run(bank, '--keep-both')).out).toEqual([
      'added 1, already there 0, may be typed in the app 0',
    ]);
    expect(await stored()).toHaveLength(2);
  });

  it.each([
    ['four days earlier', 4321, '2025-03-06', 'UAH'],
    ['more than 1.00 away', 4422, '2025-03-10', 'UAH'],
    ['in another currency', 4321, '2025-03-10', 'USD'],
  ])('does not take a record %s for the purchase', async (_what, amount, day, currency) => {
    await typeInApp(amount, day, currency);

    expect((await run([aRow()])).out).toEqual([
      'added 1, already there 0, may be typed in the app 0',
    ]);
  });

  it('does not take a purchase it added before for one typed in the app', async () => {
    await run([aRow()]);

    expect((await run([aRow({ bankRef: 'zz-2' })])).out).toEqual([
      'added 1, already there 0, may be typed in the app 0',
    ]);
  });

  it.each([
    ['a day that does not exist', { day: '2025-02-30' }],
    ['an amount with a part of a coin', { amountMinor: 1.5 }],
    ['an amount of zero', { amountMinor: 0 }],
    ['an unknown currency', { currency: 'GBP' }],
    ['a transfer', { direction: 'transfer' }],
    ['a note that is too long', { note: 'ZZ-secret'.repeat(30) }],
    ['a label that is too long', { labels: ['ZZ-secret'.repeat(7)] }],
    ['a label kept for the sheets', { labels: ['not_counted'] }],
    ['no label', { labels: [] }],
    ['more than 10 labels', { labels: Array.from({ length: 11 }, (_, i) => `ZZ-${i}`) }],
    ['a bank id that an earlier row has', { bankRef: 'zz-1' }],
    ['no bank id', { bankRef: '' }],
  ])('refuses the whole file for %s and shows only the row number', async (_what, change) => {
    const { code, err, text } = await run([
      aRow(),
      aRow({ bankRef: 'zz-2' }),
      aRow({ bankRef: 'zz-3', ...change }),
    ]);

    expect(code).toBe(1);
    expect(err).toEqual([expect.stringMatching(/^bad file - row 3: .+ - nothing added$/)]);
    expect(text).not.toMatch(/ZZ-|not_counted/);
    expect(await stored()).toEqual([]);
  });

  it.each([
    ['a file that is not JSON', 'ZZ-secret {'],
    ['a file with no list', { rows: [] }],
  ])('refuses %s without showing it', async (_what, content) => {
    const { code, err } = await run(content);

    expect(code).toBe(1);
    expect(err).toEqual([expect.stringMatching(/^bad file - .+ - nothing added$/)]);
    expect(err[0]).not.toContain('ZZ-');
  });

  it('exits 1 for a user that does not exist and for a missing file name', async () => {
    const unknown = await runAs('carol', [aRow()]);
    expect({ code: unknown.code, err: unknown.err }).toEqual({
      code: 1,
      err: ['no user carol - nothing added'],
    });

    const err: string[] = [];
    const deps = { pool, out: () => undefined, err: (line: string) => err.push(line) };
    expect(await runBankAdd(['alice'], deps)).toBe(1);
    expect(err[0]).toMatch(/^usage: npm run bank:add/);
  });
});
