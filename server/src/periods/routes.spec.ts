import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { signIn, type SignedIn } from '../../test/session.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { authPlugin } from '../auth/routes.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { periodsPlugin } from './routes.ts';

const pool = createTestPool();
let app: FastifyInstance;
let alice: TestUser;
let bob: TestUser;
let asAlice: SignedIn;
let cellNumber = 0;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  alice = await createTestUser(pool, 'alice');
  bob = await createTestUser(pool, 'bob');
  app = createBaseApp();
  await app.register(authPlugin, { pool });
  await app.register(periodsPlugin, { pool });
  await app.ready();
  asAlice = await signIn(app, alice);
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

interface Row {
  readonly day: string | null;
  readonly start: string;
  readonly end: string;
  readonly amount: number;
  readonly currency?: string;
  readonly direction: string;
  readonly category?: string;
  readonly tags?: readonly string[];
  readonly imported?: boolean;
  readonly counted?: boolean;
}

const NOVEMBER = { start: '2026-11-16', end: '2026-12-15' };

async function nameId(table: 'categories' | 'tags', userId: number, name: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO ${table} (user_id, name) VALUES ($1, $2)
     ON CONFLICT (user_id, lower(name)) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    [userId, name],
  );
  return rows[0]!.id;
}

async function sourceCell(): Promise<number> {
  cellNumber += 1;
  const file = await pool.query<{ id: number }>(
    `INSERT INTO source_files (path, sha256, layout_group) VALUES ('ZZ-2026/ZZ-sheet.xlsx', 'ZZ-hash', 'L05')
     ON CONFLICT (path) DO UPDATE SET path = EXCLUDED.path RETURNING id`,
  );
  const cell = await pool.query<{ id: number }>(
    `INSERT INTO source_cells (source_file_id, sheet, cell_range, extract_id, kind)
     VALUES ($1, 'ZZ-sheet', $2, $3, 'record') RETURNING id`,
    [file.rows[0]!.id, `B${cellNumber}`, `ZZ-extract-${cellNumber}`],
  );
  return cell.rows[0]!.id;
}

async function record(userId: number, row: Row): Promise<number> {
  const categoryId =
    row.category === undefined ? null : await nameId('categories', userId, row.category);
  const cellId = row.imported ? await sourceCell() : null;
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, source_cell_id, occurred_on, period_start, period_end, amount_minor, currency, direction, category_id, counted)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [
      userId,
      cellId,
      row.day,
      row.start,
      row.end,
      row.amount,
      row.currency ?? 'UAH',
      row.direction,
      categoryId,
      row.counted ?? true,
    ],
  );
  const id = rows[0]!.id;
  for (const tag of row.tags ?? []) {
    await pool.query('INSERT INTO record_tags (user_id, record_id, tag_id) VALUES ($1, $2, $3)', [
      userId,
      id,
      await nameId('tags', userId, tag),
    ]);
  }
  return id;
}

async function balance(
  userId: number,
  period: { start: string; end: string },
  kind: string,
  label: string,
  amount: number,
): Promise<void> {
  await pool.query(
    `INSERT INTO balances (user_id, period_start, period_end, kind, label, amount_minor, currency)
     VALUES ($1, $2, $3, $4, $5, $6, 'UAH')`,
    [userId, period.start, period.end, kind, label, amount],
  );
}

async function fixture(): Promise<void> {
  const day = '2026-11-20';
  await record(alice.id, {
    day,
    ...NOVEMBER,
    amount: 5000,
    direction: 'income',
    category: 'income',
  });
  await record(alice.id, {
    day,
    ...NOVEMBER,
    amount: 300,
    direction: 'spend',
    category: 'daily',
    tags: ['daily', 'ZZ-food'],
  });
  await record(alice.id, { day, ...NOVEMBER, amount: 200, direction: 'spend', category: 'daily' });
  await record(alice.id, { day, ...NOVEMBER, amount: 90, direction: 'transfer', category: 'pot' });
  await record(alice.id, {
    day,
    ...NOVEMBER,
    amount: 100,
    direction: 'transfer',
    category: 'pot:ZZ-a',
  });
  await record(alice.id, {
    day,
    ...NOVEMBER,
    amount: 50,
    currency: 'USD',
    direction: 'transfer',
    category: 'savings:ZZ-USD',
  });
  await record(alice.id, {
    day,
    ...NOVEMBER,
    amount: 70,
    direction: 'spend',
    category: 'ZZ-custom',
  });
  await record(alice.id, { day: null, ...NOVEMBER, amount: 40, direction: 'planned' });
  await balance(alice.id, NOVEMBER, 'pot', 'ZZ-a', 1000);
  await balance(alice.id, NOVEMBER, 'on_hand', 'ZZ-cash', 2000);
  await balance(alice.id, { start: '2026-10-16', end: '2026-11-15' }, 'on_hand', 'ZZ-cash', 1500);
  const september = { day: '2026-09-20', start: '2026-09-16', amount: 10, direction: 'spend' };
  await record(alice.id, { ...september, end: '2026-10-15' });
  await record(alice.id, { ...september, end: '2026-10-20' });
  await record(bob.id, { day, ...NOVEMBER, amount: 999, direction: 'spend', category: 'ZZ-bob' });
  await balance(bob.id, NOVEMBER, 'on_hand', 'ZZ-bob', 999);
}

function get(url: string, as: SignedIn = asAlice) {
  return app.inject({ method: 'GET', url, cookies: as.cookies });
}

function putSettings(payload: unknown, as: SignedIn = asAlice) {
  return app.inject({
    method: 'PUT',
    url: '/api/settings',
    payload: payload as object,
    cookies: as.cookies,
    headers: as.headers,
  });
}

const zero = { income: 0, spend: 0, transfer: 0, carryOver: 0, planned: 0 };

describe('GET /api/periods', () => {
  it('lists one period per start, newest first, with the current period for today', async () => {
    await fixture();

    const res = await get('/api/periods?today=2026-12-07');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      periods: [
        { start: '2026-11-16', end: '2026-12-15', records: 8 },
        { start: '2026-10-16', end: '2026-11-15', records: 0 },
        { start: '2026-09-16', end: '2026-10-20', records: 2 },
      ],
      current: { start: '2026-11-16', end: '2026-12-15' },
    });
  });

  it.each(['', '?today=2026-02-30', '?today=december', '?today=2026-12-07&x=1'])(
    'refuses %s with 400',
    async (query) => {
      expect((await get(`/api/periods${query}`)).statusCode).toBe(400);
    },
  );

  it('answers 401 without a session', async () => {
    expect(
      (await app.inject({ method: 'GET', url: '/api/periods?today=2026-12-07' })).statusCode,
    ).toBe(401);
  });
});

describe('GET /api/periods/:start/categories', () => {
  it('sums every direction per category, in the sheet order, with no category last', async () => {
    await fixture();

    const res = await get('/api/periods/2026-11-16/categories');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      {
        name: 'income',
        kind: 'sheet',
        records: 1,
        totals: [{ currency: 'UAH', ...zero, income: 5000 }],
      },
      {
        name: 'daily',
        kind: 'sheet',
        records: 2,
        totals: [{ currency: 'UAH', ...zero, spend: 500 }],
      },
      {
        name: 'pot',
        kind: 'pot',
        records: 1,
        totals: [{ currency: 'UAH', ...zero, transfer: 90 }],
      },
      {
        name: 'pot:ZZ-a',
        kind: 'pot',
        records: 1,
        totals: [{ currency: 'UAH', ...zero, transfer: 100 }],
      },
      {
        name: 'savings:ZZ-USD',
        kind: 'savings',
        records: 1,
        totals: [{ currency: 'USD', ...zero, transfer: 50 }],
      },
      {
        name: 'ZZ-custom',
        kind: 'custom',
        records: 1,
        totals: [{ currency: 'UAH', ...zero, spend: 70 }],
      },
      { name: null, kind: 'none', records: 1, totals: [{ currency: 'UAH', ...zero, planned: 40 }] },
    ]);
  });

  it.each(['income', 'spend', 'transfer', 'carry_over', 'planned'])(
    'leaves an uncounted %s out of its sum and keeps it in the record count',
    async (direction) => {
      const row = { day: '2026-11-20', ...NOVEMBER, direction, category: 'savings:ZZ-USD' };
      await record(alice.id, { ...row, amount: -50000 });
      await record(alice.id, { ...row, amount: 50000, counted: false });

      const [category] = (await get('/api/periods/2026-11-16/categories')).json();

      const key = direction === 'carry_over' ? 'carryOver' : direction;
      expect(category).toMatchObject({
        records: 2,
        totals: [{ currency: 'UAH', ...zero, [key]: -50000 }],
      });
    },
  );

  it('lists a category with only uncounted records, with zeros', async () => {
    const row = { day: '2026-11-20', ...NOVEMBER, direction: 'spend', category: 'daily' };
    await record(alice.id, { ...row, amount: 500, counted: false });

    expect((await get('/api/periods/2026-11-16/categories')).json()).toEqual([
      { name: 'daily', kind: 'sheet', records: 1, totals: [{ currency: 'UAH', ...zero }] },
    ]);
  });

  it('answers an unknown period with no categories and a malformed one with 400', async () => {
    await fixture();

    expect((await get('/api/periods/2020-01-16/categories')).json()).toEqual([]);
    expect((await get('/api/periods/2026-13-01/categories')).statusCode).toBe(400);
  });
});

describe('GET /api/periods/:start/balances', () => {
  it('returns the period balances ordered by kind then name', async () => {
    await fixture();

    const res = await get('/api/periods/2026-11-16/balances');

    expect(res.json()).toEqual([
      { kind: 'on_hand', name: 'ZZ-cash', amountMinor: 2000, currency: 'UAH' },
      { kind: 'pot', name: 'ZZ-a', amountMinor: 1000, currency: 'UAH' },
    ]);
  });

  it('shows the Ukrainian name of a balance and keeps the order of the stored names', async () => {
    await balance(alice.id, NOVEMBER, 'pot', 'ЗЗ-а-отпуск', 100);
    await balance(alice.id, NOVEMBER, 'pot', 'ЗЗ-б', 200);
    await pool.query(
      `INSERT INTO text_translations (user_id, original, uk)
       VALUES ($1, 'ЗЗ-а-отпуск', 'ЗЗ-відпустка')`,
      [alice.id],
    );

    const res = await get('/api/periods/2026-11-16/balances');

    expect(res.json<{ name: string }[]>().map(({ name }) => name)).toEqual([
      'ЗЗ-відпустка',
      'ЗЗ-б',
    ]);
  });
});

describe('GET /api/names', () => {
  it('sends each category with its kind, icon and Ukrainian name, and labels that are not category names', async () => {
    await fixture();
    await pool.query(`UPDATE categories SET icon = 'mug-hot' WHERE name IN ('ZZ-custom', 'daily')`);
    await pool.query(
      `UPDATE categories SET name_uk = 'ЗЗ-Своя' WHERE name IN ('ZZ-custom', 'daily')`,
    );
    await pool.query(`UPDATE tags SET name_uk = 'ЗЗ-Їжа' WHERE name = 'ZZ-food'`);

    const res = await get('/api/names');

    expect(res.json()).toEqual({
      categories: [
        { name: 'income', kind: 'sheet', icon: null, nameUk: null },
        { name: 'carry_over', kind: 'sheet', icon: null, nameUk: null },
        { name: 'mandatory', kind: 'sheet', icon: null, nameUk: null },
        { name: 'planned', kind: 'sheet', icon: null, nameUk: null },
        { name: 'subscriptions', kind: 'sheet', icon: null, nameUk: null },
        { name: 'daily', kind: 'sheet', icon: 'mug-hot', nameUk: 'ЗЗ-Своя' },
        { name: 'personal', kind: 'sheet', icon: null, nameUk: null },
        { name: 'apartment', kind: 'sheet', icon: null, nameUk: null },
        { name: 'cash_ledger', kind: 'sheet', icon: null, nameUk: null },
        { name: 'pot', kind: 'pot', icon: null, nameUk: null },
        { name: 'pot:ZZ-a', kind: 'pot', icon: null, nameUk: null },
        { name: 'savings:ZZ-USD', kind: 'savings', icon: null, nameUk: null },
        { name: 'ZZ-custom', kind: 'custom', icon: 'mug-hot', nameUk: 'ЗЗ-Своя' },
      ],
      labels: [{ name: 'ZZ-food', nameUk: 'ЗЗ-Їжа' }],
    });
  });
});

describe('GET /api/names labels', () => {
  const day = '2026-11-20';

  it('lists a label that only records of the category with the same name carry', async () => {
    await record(alice.id, {
      day,
      ...NOVEMBER,
      amount: 1,
      direction: 'spend',
      category: 'ZZ-Car',
      tags: ['ZZ-Car'],
    });

    expect((await get('/api/names')).json().labels).toEqual([{ name: 'ZZ-Car', nameUk: null }]);
  });

  it('lists a label named like a category when a record outside it carries it', async () => {
    await record(alice.id, {
      day,
      ...NOVEMBER,
      amount: 1,
      direction: 'spend',
      category: 'ZZ-Car',
      tags: ['ZZ-Car'],
    });
    await record(alice.id, {
      day,
      ...NOVEMBER,
      amount: 1,
      direction: 'spend',
      category: 'daily',
      tags: ['ZZ-Car'],
    });

    expect((await get('/api/names')).json().labels).toEqual([{ name: 'ZZ-Car', nameUk: null }]);
  });

  it('lists a topic label on a daily record and hides the own-category and flag tags', async () => {
    await record(alice.id, {
      day,
      ...NOVEMBER,
      amount: 1,
      direction: 'spend',
      category: 'daily',
      tags: ['daily', 'subscriptions', 'pot'],
    });

    expect((await get('/api/names')).json().labels).toEqual([
      { name: 'subscriptions', nameUk: null },
    ]);
  });

  it('lists one sheet category for a category kept in its sheet spelling', async () => {
    await record(alice.id, { day, ...NOVEMBER, amount: 1, direction: 'spend', category: 'Daily' });

    const { categories } = (await get('/api/names')).json<{ categories: { name: string }[] }>();
    expect(categories.filter(({ name }) => name.toLowerCase() === 'daily')).toEqual([
      { name: 'daily', kind: 'sheet', icon: null, nameUk: null },
    ]);
  });
});

describe('the period start day', () => {
  it('starts at 16', async () => {
    expect((await get('/api/settings')).json()).toEqual({ periodStartDay: 16 });
  });

  it('moves app records outside the sheets to the new periods and keeps imported ones', async () => {
    const imported = await record(alice.id, {
      day: '2026-12-01',
      ...NOVEMBER,
      amount: 10,
      direction: 'spend',
      imported: true,
    });
    const inside = await record(alice.id, {
      day: '2026-12-10',
      ...NOVEMBER,
      amount: 10,
      direction: 'spend',
    });
    const after = await record(alice.id, {
      day: '2026-12-20',
      start: '2026-12-16',
      end: '2027-01-15',
      amount: 10,
      direction: 'spend',
    });
    const later = await record(alice.id, {
      day: '2027-01-20',
      start: '2027-01-16',
      end: '2027-02-15',
      amount: 10,
      direction: 'spend',
    });

    const res = await putSettings({ periodStartDay: 1 });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ periodStartDay: 1, recordsMoved: 2 });
    const { rows } = await pool.query<{ id: number; period_start: string; period_end: string }>(
      'SELECT id, period_start, period_end FROM records WHERE user_id = $1 ORDER BY id',
      [alice.id],
    );
    expect(rows).toEqual([
      { id: imported, period_start: '2026-11-16', period_end: '2026-12-15' },
      { id: inside, period_start: '2026-11-16', period_end: '2026-12-15' },
      { id: after, period_start: '2026-12-16', period_end: '2026-12-31' },
      { id: later, period_start: '2027-01-01', period_end: '2027-01-31' },
    ]);
    expect((await get('/api/settings')).json()).toEqual({ periodStartDay: 1 });
  });

  it("never moves another user's records", async () => {
    const bobs = await record(bob.id, {
      day: '2026-12-20',
      start: '2026-12-16',
      end: '2027-01-15',
      amount: 10,
      direction: 'spend',
    });

    await putSettings({ periodStartDay: 1 });

    const { rows } = await pool.query<{ period_start: string }>(
      'SELECT period_start FROM records WHERE id = $1',
      [bobs],
    );
    expect(rows[0]!.period_start).toBe('2026-12-16');
  });

  it.each([[29], [0], ['16'], [16.5], [{}]])('refuses %j with 400', async (value) => {
    expect((await putSettings({ periodStartDay: value })).statusCode).toBe(400);
  });

  it('refuses an extra property with 400', async () => {
    expect((await putSettings({ periodStartDay: 1, other: 1 })).statusCode).toBe(400);
  });

  it('answers 403 without the XSRF header', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { periodStartDay: 1 },
      cookies: asAlice.cookies,
    });

    expect(res.statusCode).toBe(403);
  });
});
