import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { signIn, type SignedIn } from '../../test/session.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { authPlugin } from '../auth/routes.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { listStorages } from '../storages/repository.ts';
import { recordsPlugin } from './routes.ts';

interface Page {
  items: { id: number; occurredOn: string | null; periodStart: string; note: string | null }[];
  nextCursor: string | null;
}

const pool = createTestPool();
let app: FastifyInstance;
let alice: TestUser;
let bob: TestUser;
let asAlice: SignedIn;

const valid = { occurredOn: '2026-03-14', amountMinor: 12345, currency: 'UAH', direction: 'spend' };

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
  await app.register(recordsPlugin, { pool });
  await app.ready();
  asAlice = await signIn(app, alice);
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

function create(payload: object, as: SignedIn = asAlice) {
  return app.inject({
    method: 'POST',
    url: '/api/records',
    payload,
    cookies: as.cookies,
    headers: as.headers,
  });
}

function list(query = '', as: SignedIn = asAlice) {
  return app.inject({ method: 'GET', url: `/api/records${query}`, cookies: as.cookies });
}

async function page(query = '', as: SignedIn = asAlice): Promise<Page> {
  const res = await list(query, as);
  expect(res.statusCode).toBe(200);
  return res.json<Page>();
}

describe('POST /api/records', () => {
  it('creates a record that the list returns with every contract field', async () => {
    const res = await create({ ...valid, note: 'groceries' });
    expect(res.statusCode).toBe(201);
    const created = res.json();
    expect(created).toEqual({
      id: expect.any(Number),
      occurredOn: '2026-03-14',
      periodStart: '2026-02-16',
      periodEnd: '2026-03-15',
      amountMinor: 12345,
      currency: 'UAH',
      direction: 'spend',
      note: 'groceries',
      storageId: null,
      storageGuessed: false,
      moveId: null,
      saving: null,
      unsettledCellId: null,
      fromSheet: false,
      category: null,
      categoryKind: null,
      labels: [],
      counted: true,
      cameBack: false,
      createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/),
    });
    expect((await page()).items).toEqual([created]);
  });

  it('round-trips a negative amount', async () => {
    const res = await create({ ...valid, amountMinor: -1230 });
    expect(res.json().amountMinor).toBe(-1230);
  });

  it('trims the note and stores a blank one as null', async () => {
    expect((await create({ ...valid, note: '  rent  ' })).json().note).toBe('rent');
    expect((await create({ ...valid, note: '   ' })).json().note).toBeNull();
  });

  it.each([
    ['a string amount', { ...valid, amountMinor: '12' }],
    ['a zero amount', { ...valid, amountMinor: 0 }],
    ['an amount past 15 digits', { ...valid, amountMinor: 1_000_000_000_000_000 }],
    ['a day that does not exist', { ...valid, occurredOn: '2026-02-30' }],
    ['year zero', { ...valid, occurredOn: '0000-01-01' }],
    ['an unknown currency', { ...valid, currency: 'GBP' }],
    ['an unknown direction', { ...valid, direction: 'gift' }],
    ['an extra property', { ...valid, userId: 2 }],
    ['a note over 200 characters', { ...valid, note: 'x'.repeat(201) }],
  ])('refuses %s with 400', async (_name, payload) => {
    const res = await create(payload);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
  });

  it('accepts the last day of February in a leap year', async () => {
    expect((await create({ ...valid, occurredOn: '2028-02-29' })).statusCode).toBe(201);
  });

  it('answers 403 without the XSRF header', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/records',
      payload: valid,
      cookies: asAlice.cookies,
    });
    expect(res.statusCode).toBe(403);
  });

  it('answers 401 without a session', async () => {
    expect(
      (await app.inject({ method: 'POST', url: '/api/records', payload: valid })).statusCode,
    ).toBe(401);
  });
});

describe('GET /api/records', () => {
  it.each([
    '?limit=0',
    '?limit=101',
    '?limit=abc',
    '?cursor=not*base64',
    '?cursor=bm9wZQ',
    '?other=1',
  ])('refuses %s with 400', async (query) => {
    expect((await list(query)).statusCode).toBe(400);
  });

  it('refuses a cursor whose id is past the 15-digit range', async () => {
    const cursor = Buffer.from(JSON.stringify({ d: '2026-01-01', i: 1e16 })).toString('base64url');
    expect((await list(`?cursor=${cursor}`)).statusCode).toBe(400);
  });

  it('pages newest first with a keyset cursor', async () => {
    for (const day of ['2026-01-20', '2026-02-20', '2026-03-20'])
      await create({ ...valid, occurredOn: day });
    const first = await page('?limit=2');
    expect(first.items.map((r) => r.periodStart)).toEqual(['2026-03-16', '2026-02-16']);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = await page(`?limit=2&cursor=${first.nextCursor}`);
    expect(second.items.map((r) => r.periodStart)).toEqual(['2026-01-16']);
    expect(second.nextCursor).toBeNull();
  });

  it('orders a record with no day by its period start, and a page boundary still reaches it', async () => {
    await create({ ...valid, occurredOn: '2026-05-20' });
    await pool.query(
      `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction)
       VALUES ($1, NULL, '2026-05-01', '2026-05-31', 500, 'UAH', 'income')`,
      [alice.id],
    );
    await create({ ...valid, occurredOn: '2026-04-30' });
    const first = await page('?limit=1');
    expect(first.items.map((r) => r.periodStart)).toEqual(['2026-05-16']);
    const second = await page(`?limit=1&cursor=${first.nextCursor}`);
    expect(second.items).toMatchObject([{ occurredOn: null, periodStart: '2026-05-01' }]);
    const third = await page(`?limit=1&cursor=${second.nextCursor}`);
    expect(third.items.map((r) => r.periodStart)).toEqual(['2026-04-16']);
  });

  it('never shows one user the records of another', async () => {
    await create(valid);
    expect((await page('', await signIn(app, bob))).items).toEqual([]);
  });
});

describe('the session check runs before input checks', () => {
  it.each([
    ['GET with a bad limit', { method: 'GET', url: '/api/records?limit=abc' }],
    [
      'POST with a bad body',
      { method: 'POST', url: '/api/records', payload: { amountMinor: 'x' } },
    ],
    [
      'POST with text/plain',
      {
        method: 'POST',
        url: '/api/records',
        payload: 'x',
        headers: { 'content-type': 'text/plain' },
      },
    ],
    ['DELETE with a bad id', { method: 'DELETE', url: '/api/records/abc' }],
  ] as const)('answers 401 for %s without a session', async (_name, req) => {
    const res = await app.inject(req);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('unauthenticated');
  });

  it('answers 403 for a bad body with a session but no XSRF header', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/records',
      payload: { amountMinor: 'x' },
      cookies: asAlice.cookies,
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('DELETE /api/records/:id', () => {
  it('deletes the user own record', async () => {
    const { id } = (await create(valid)).json<{ id: number }>();
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/records/${id}`,
      cookies: asAlice.cookies,
      headers: asAlice.headers,
    });
    expect(res.statusCode).toBe(204);
    expect((await page()).items).toEqual([]);
  });

  it('keeps a record from a sheet, because the next import would bring it back', async () => {
    const id = await imported(alice.id, NOVEMBER, 'daily');

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/records/${id}`,
      cookies: asAlice.cookies,
      headers: asAlice.headers,
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().error.reason).toBe('sheet_record');
    expect((await page()).items).toMatchObject([{ id, fromSheet: true }]);
  });

  it('answers 404 for another user record and leaves it in place', async () => {
    const { id } = (await create(valid)).json<{ id: number }>();
    const asBob = await signIn(app, bob);
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/records/${id}`,
      cookies: asBob.cookies,
      headers: asBob.headers,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
    expect((await page()).items).toHaveLength(1);
  });

  it('answers 404 for a missing id', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/records/999999',
      cookies: asAlice.cookies,
      headers: asAlice.headers,
    });
    expect(res.statusCode).toBe(404);
  });

  it.each(['0', 'abc', '-1', '1234567890123456'])('refuses id %s with 400', async (id) => {
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/records/${id}`,
      cookies: asAlice.cookies,
      headers: asAlice.headers,
    });
    expect(res.statusCode).toBe(400);
  });

  it('answers 403 without the XSRF header', async () => {
    const { id } = (await create(valid)).json<{ id: number }>();
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/records/${id}`,
      cookies: asAlice.cookies,
    });
    expect(res.statusCode).toBe(403);
  });
});

async function storageOf(userId: number, name: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    "INSERT INTO storages (user_id, name, kind) VALUES ($1, $2, 'bank_account') RETURNING id",
    [userId, name],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('storage insert returned no id');
  return id;
}

describe('records and storages', () => {
  it('creates a record with a storage and answers its storage and no move', async () => {
    const bank = await storageOf(alice.id, 'Bank');
    const res = await create({ ...valid, storageId: bank });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ storageId: bank, moveId: null });
    expect((await page()).items).toMatchObject([{ storageId: bank }]);
  });

  it.each(['planned', 'carry_over', 'transfer'])(
    'refuses a storage on a %s record',
    async (direction) => {
      const bank = await storageOf(alice.id, 'Bank');
      const res = await create({ ...valid, direction, storageId: bank });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
    },
  );

  it("answers another user's storage as an unknown storage", async () => {
    const bobsBank = await storageOf(bob.id, 'Bank');
    const res = await create({ ...valid, storageId: bobsBank });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('Unknown storage.');
  });

  it('still names an unknown currency as such', async () => {
    const res = await create({ ...valid, currency: 'GBP' });
    expect(res.json().error.message).toBe('Unknown currency.');
  });
});

let cellNumber = 0;

async function imported(
  userId: number,
  period: { start: string; end: string },
  category: string | null = null,
  tags: readonly string[] = [],
): Promise<number> {
  cellNumber += 1;
  const file = await pool.query<{ id: number }>(
    `INSERT INTO source_files (path, sha256, layout_group) VALUES ($1, 'ZZ-hash', 'L05')
     ON CONFLICT (path) DO UPDATE SET path = EXCLUDED.path RETURNING id`,
    ['ZZ-2026/ZZ-sheet.xlsx'],
  );
  const cell = await pool.query<{ id: number }>(
    `INSERT INTO source_cells (source_file_id, sheet, cell_range, extract_id, kind)
     VALUES ($1, 'ZZ-sheet', $2, $3, 'record') RETURNING id`,
    [file.rows[0]!.id, `B${cellNumber}`, `ZZ-extract-${cellNumber}`],
  );
  let categoryId: number | null = null;
  if (category !== null) {
    const found = await pool.query<{ id: number }>(
      `INSERT INTO categories (user_id, name) VALUES ($1, $2)
       ON CONFLICT (user_id, lower(name)) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      [userId, category],
    );
    categoryId = found.rows[0]!.id;
  }
  const record = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, source_cell_id, occurred_on, period_start, period_end, amount_minor, currency, direction, category_id)
     VALUES ($1, $2, $3, $3, $4, 100, 'UAH', 'spend', $5) RETURNING id`,
    [userId, cell.rows[0]!.id, period.start, period.end, categoryId],
  );
  const recordId = record.rows[0]!.id;
  for (const tag of tags) {
    const found = await pool.query<{ id: number }>(
      `INSERT INTO tags (user_id, name) VALUES ($1, $2)
       ON CONFLICT (user_id, lower(name)) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      [userId, tag],
    );
    await pool.query('INSERT INTO record_tags (user_id, record_id, tag_id) VALUES ($1, $2, $3)', [
      userId,
      recordId,
      found.rows[0]!.id,
    ]);
  }
  return recordId;
}

async function unsettledCell(userId: number): Promise<number> {
  cellNumber += 1;
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO unsettled_cells (user_id, file, sheet, cell_range, seen, question)
     VALUES ($1, 'ZZ-2026/ZZ-sheet.xlsx', 'ZZ-sheet', $2, 'ZZ-seen', 'ZZ-question') RETURNING id`,
    [userId, `C${cellNumber}`],
  );
  return rows[0]!.id;
}

function patch(id: number, payload: object, as: SignedIn = asAlice) {
  return app.inject({
    method: 'PATCH',
    url: `/api/records/${id}`,
    payload,
    cookies: as.cookies,
    headers: as.headers,
  });
}

function getOne(id: number, as: SignedIn = asAlice) {
  return app.inject({ method: 'GET', url: `/api/records/${id}`, cookies: as.cookies });
}

async function moveLegs(round = 0): Promise<[number, number]> {
  const bank = await storageOf(alice.id, `Bank ${round}`);
  const vault = await storageOf(alice.id, `Vault ${round}`);
  const { rows } = await pool.query<{ id: number }>(
    'INSERT INTO moves (user_id) VALUES ($1) RETURNING id',
    [alice.id],
  );
  const legs = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, storage_id, move_id)
     VALUES ($1, '2026-03-01', '2026-03-01', '2026-03-01', -100, 'UAH', 'transfer', $2, $4),
            ($1, '2026-03-01', '2026-03-01', '2026-03-01', 100, 'UAH', 'transfer', $3, $4)
     RETURNING id`,
    [alice.id, bank, vault, rows[0]!.id],
  );
  return [legs.rows[0]!.id, legs.rows[1]!.id];
}

const NOVEMBER = { start: '2026-11-16', end: '2026-12-15' };

describe('sheet periods', () => {
  it('gives a new record the imported period that holds its day', async () => {
    await imported(alice.id, NOVEMBER);

    const res = await create({ ...valid, occurredOn: '2026-12-07' });

    expect(res.json()).toMatchObject({ periodStart: '2026-11-16', periodEnd: '2026-12-15' });
  });

  it('computes a 16th-to-15th period when no sheet holds the day', async () => {
    const res = await create({ ...valid, occurredOn: '2026-12-16' });

    expect(res.json()).toMatchObject({ periodStart: '2026-12-16', periodEnd: '2027-01-15' });
  });

  it('lists one period, and one category in it, with the period and category filters', async () => {
    await imported(alice.id, NOVEMBER, 'ZZ-daily');
    await create({ ...valid, occurredOn: '2026-12-07', category: 'ZZ-daily' });
    await create({ ...valid, occurredOn: '2026-12-08' });
    await create({ ...valid, occurredOn: '2026-12-20', category: 'ZZ-daily' });

    expect((await page('?period=2026-11-16')).items).toHaveLength(3);
    expect((await page('?period=2026-11-16&category=ZZ-daily')).items).toHaveLength(2);
    expect((await page('?period=2026-11-16&category=-')).items).toHaveLength(1);
  });

  it.each(['?month=2026-03', '?period=2026-13-01', '?period=march'])(
    'refuses %s with 400',
    async (query) => {
      expect((await list(query)).statusCode).toBe(400);
    },
  );
});

describe('categories and labels', () => {
  it('creates a record with a category and labels', async () => {
    const res = await create({ ...valid, category: 'ZZ-daily', labels: ['ZZ-food', 'ZZ-bread'] });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ category: 'ZZ-daily', labels: ['ZZ-bread', 'ZZ-food'] });
  });

  it.each([
    ['daily', 'sheet'],
    ['pot:ZZ-cafe', 'pot'],
    ['savings:ZZ-car', 'savings'],
    ['ZZ-custom', 'custom'],
    [null, null],
  ])('sends the category %j with its kind %j', async (category, categoryKind) => {
    const res = await create({ ...valid, category });

    expect(res.json()).toMatchObject({ category, categoryKind });
    expect((await getOne(res.json().id)).json()).toMatchObject({ category, categoryKind });
  });

  it('leaves out the mark the import put on a sheet category', async () => {
    const id = await imported(alice.id, NOVEMBER, 'daily', ['daily', 'ZZ-food']);

    expect((await getOne(id)).json()).toMatchObject({ category: 'daily', labels: ['ZZ-food'] });
  });

  it('changes the category and every label of an imported record', async () => {
    const id = await imported(alice.id, NOVEMBER, 'ZZ-daily', ['ZZ-daily', 'ZZ-food']);

    const res = await patch(id, { category: 'ZZ-mandatory', labels: ['ZZ-rent'] });

    expect(res.statusCode).toBe(200);
    expect((await getOne(id)).json()).toMatchObject({
      category: 'ZZ-mandatory',
      labels: ['ZZ-rent'],
    });
    const tags = await pool.query<{ name: string }>(
      'SELECT t.name FROM record_tags AS rt JOIN tags AS t ON t.id = rt.tag_id WHERE rt.record_id = $1',
      [id],
    );
    expect(tags.rows).toEqual([{ name: 'ZZ-rent' }]);
    const marked = await pool.query<{ marked: boolean }>(
      'SELECT user_classified_at IS NOT NULL AS marked FROM records WHERE id = $1',
      [id],
    );
    expect(marked.rows[0]!.marked).toBe(true);
  });

  it('stores trim-equal labels once', async () => {
    const id = (await create(valid)).json().id;

    await patch(id, { category: null, labels: ['ZZ-food', ' ZZ-food', 'ZZ-food '] });

    expect((await getOne(id)).json()).toMatchObject({ category: null, labels: ['ZZ-food'] });
  });

  it.each([
    ['the reserved name -', { category: '-', labels: [] }],
    ['a label of 61 characters', { category: null, labels: ['x'.repeat(61)] }],
    ['a blank label', { category: null, labels: ['  '] }],
    ['21 labels', { category: null, labels: Array.from({ length: 21 }, (_, i) => `ZZ-${i}`) }],
    ['no labels field', { category: null }],
    ['an extra property', { category: null, labels: [], currency: 'USD' }],
  ])('refuses %s with 400', async (_name, payload) => {
    const id = (await create(valid)).json().id;

    const res = await patch(id, payload);

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
  });

  it('stores two spellings of a label once', async () => {
    const id = (await create(valid)).json().id;

    const res = await patch(id, { category: null, labels: ['ZZ-x', 'zz-X'] });

    expect(res.statusCode).toBe(200);
    expect(res.json().labels).toEqual(['ZZ-x']);
    const tags = await pool.query('SELECT 1 FROM tags WHERE user_id = $1', [alice.id]);
    expect(tags.rowCount).toBe(1);
  });

  it('shows a label named like its category, and hides only the mark the import adds', async () => {
    const own = await imported(alice.id, NOVEMBER, 'ZZ-Car', ['ZZ-Car']);
    const pot = await imported(alice.id, NOVEMBER, 'pot:ZZ-Cafe', ['pot', 'ZZ-Cafe']);
    const income = await imported(alice.id, NOVEMBER, 'income', ['Income']);
    const daily = await imported(alice.id, NOVEMBER, 'daily', ['daily', 'subscriptions']);
    const elsewhere = await imported(alice.id, NOVEMBER, 'daily', ['ZZ-Car']);

    expect((await getOne(own)).json().labels).toEqual(['ZZ-Car']);
    expect((await getOne(pot)).json().labels).toEqual(['ZZ-Cafe']);
    expect((await getOne(income)).json().labels).toEqual(['Income']);
    expect((await getOne(daily)).json().labels).toEqual(['subscriptions']);
    expect((await getOne(elsewhere)).json().labels).toEqual(['ZZ-Car']);
  });

  it('hides the flag tags the sheets import adds', async () => {
    const id = await imported(alice.id, NOVEMBER, 'pot', ['pot', 'ZZ-food']);

    expect((await getOne(id)).json().labels).toEqual(['ZZ-food']);
  });

  it('keeps the hidden category and flag tags when the labels change', async () => {
    const id = await imported(alice.id, NOVEMBER, 'daily', ['daily', 'pot', 'ZZ-food']);

    const res = await patch(id, { category: 'Daily', labels: ['ZZ-rent'] });

    expect(res.json()).toMatchObject({ category: 'daily', labels: ['ZZ-rent'] });
    const tags = await pool.query<{ name: string }>(
      `SELECT t.name FROM record_tags AS rt JOIN tags AS t ON t.id = rt.tag_id
        WHERE rt.record_id = $1 ORDER BY t.name`,
      [id],
    );
    expect(tags.rows.map((row) => row.name).sort()).toEqual(['ZZ-rent', 'daily', 'pot']);
  });

  it('filters by a category in any spelling', async () => {
    const id = await imported(alice.id, NOVEMBER, 'ZZ-Car');
    await imported(alice.id, NOVEMBER, 'ZZ-other');

    expect((await page('?category=zz-car')).items.map((r) => r.id)).toEqual([id]);
  });

  it("answers 404 for another user's record, on GET and PATCH", async () => {
    const id = await imported(bob.id, NOVEMBER, 'ZZ-daily');

    expect((await getOne(id)).statusCode).toBe(404);
    expect((await patch(id, { category: null, labels: [] })).statusCode).toBe(404);
  });

  it('answers 403 for a PATCH without the XSRF header', async () => {
    const id = (await create(valid)).json().id;

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/records/${id}`,
      payload: { category: null, labels: [] },
      cookies: asAlice.cookies,
    });

    expect(res.statusCode).toBe(403);
  });
});

describe('the mark for money that came back', () => {
  const same = { category: null, labels: [] };
  const back = { counted: false, cameBack: true };

  it('takes a new record out of the totals, whatever the counted mark says', async () => {
    const id = await idOf({ cameBack: true, counted: true });

    expect((await getOne(id)).json()).toMatchObject(back);
  });

  it('takes a record out of the totals, and a change that names no mark keeps it', async () => {
    const id = await idOf({});

    expect((await patch(id, { ...same, cameBack: true })).json()).toMatchObject(back);
    expect((await patch(id, same)).json()).toMatchObject(back);
  });

  it('goes away with the mark off, and when the record counts again', async () => {
    const counts = { counted: true, cameBack: false };
    const id = await idOf({ cameBack: true });

    expect((await patch(id, { ...same, ...counts })).json()).toMatchObject(counts);
    await patch(id, { ...same, cameBack: true });
    expect((await patch(id, { ...same, counted: true })).json()).toMatchObject(counts);
  });

  it('works on a record from a sheet', async () => {
    const id = await imported(alice.id, NOVEMBER);

    expect((await patch(id, { ...same, cameBack: true })).json()).toMatchObject(back);
  });

  it('is refused on a side of a move, which never counts', async () => {
    const [out] = await moveLegs();

    const res = await patch(out, { ...same, cameBack: true });

    expect(res.statusCode).toBe(409);
    expect(res.json().error.reason).toBe('move_leg');
    expect((await patch(out, { ...same, cameBack: false })).statusCode).toBe(200);
  });

  it("leaves another user's record as it is", async () => {
    const id = await imported(bob.id, NOVEMBER);

    expect((await patch(id, { ...same, cameBack: true })).statusCode).toBe(404);
    const { rows } = await pool.query('SELECT came_back FROM records WHERE id = $1', [id]);
    expect(rows).toEqual([{ came_back: false }]);
  });

  it.each(['no', 0, null])('refuses the mark %j', async (cameBack) => {
    const id = await idOf({});

    expect((await patch(id, { ...same, cameBack })).statusCode).toBe(400);
    expect((await create({ ...valid, cameBack })).statusCode).toBe(400);
  });

  it('filters the list', async () => {
    const marked = await idOf({ cameBack: true });
    const plain = await idOf({ counted: false });

    expect(await idsOf('?cameBack=yes')).toEqual([marked]);
    expect(await idsOf('?cameBack=no')).toEqual([plain]);
  });
});

describe('the counted mark', () => {
  const same = { category: null, labels: [] };

  it('stores a record that does not count', async () => {
    const res = await create({ ...valid, counted: false });

    expect(res.statusCode).toBe(201);
    expect((await getOne(res.json().id)).json()).toMatchObject({ counted: false });
  });

  it('changes the mark, and a change that names none keeps it', async () => {
    const id = (await create(valid)).json().id;

    expect((await patch(id, { ...same, counted: false })).json()).toMatchObject({ counted: false });
    expect((await patch(id, same)).json()).toMatchObject({ counted: false });
    expect((await patch(id, { ...same, counted: true })).json()).toMatchObject({ counted: true });
  });

  it.each(['no', 0, null])('refuses the mark %j', async (counted) => {
    const id = (await create(valid)).json().id;

    expect((await patch(id, { ...same, counted })).statusCode).toBe(400);
    expect((await create({ ...valid, counted })).statusCode).toBe(400);
  });

  it("leaves another user's record as it is", async () => {
    const id = await imported(bob.id, NOVEMBER);

    expect((await patch(id, { ...same, counted: false })).statusCode).toBe(404);
    const { rows } = await pool.query('SELECT counted FROM records WHERE id = $1', [id]);
    expect(rows).toEqual([{ counted: true }]);
  });

  it('sets both legs of a move, and only the named leg gets the category', async () => {
    const [out, into] = await moveLegs();

    await patch(out, { category: 'ZZ-mine', labels: [], counted: false });

    expect((await getOne(out)).json()).toMatchObject({ counted: false, category: 'ZZ-mine' });
    expect((await getOne(into)).json()).toMatchObject({ counted: false, category: null });
  });

  it('answers two changes sent at once on opposite legs of a move', async () => {
    const [out, into] = await moveLegs();

    const answers = await Promise.all(
      Array.from({ length: 8 }, (_, i) => patch(i % 2 ? out : into, { ...same, counted: i > 3 })),
    );

    expect(answers.map((res) => res.statusCode)).toEqual(Array(8).fill(200));
    const { rows } = await pool.query('SELECT DISTINCT counted FROM records WHERE id = ANY($1)', [
      [out, into],
    ]);
    expect(rows).toHaveLength(1);
  });
});

describe('records made from sheet cells', () => {
  it('links a record to an open cell, once', async () => {
    const cell = await unsettledCell(alice.id);

    const first = await create({ ...valid, unsettledCellId: cell });
    const second = await create({ ...valid, unsettledCellId: cell });

    expect(first.statusCode).toBe(201);
    expect(first.json().unsettledCellId).toBe(cell);
    expect(second.statusCode).toBe(409);
  });

  it('gives a cell to one of the records sent at once and refuses the others', async () => {
    for (let round = 0; round < 10; round += 1) {
      const cell = await unsettledCell(alice.id);

      const answers = await Promise.all(
        Array.from({ length: 4 }, () => create({ ...valid, unsettledCellId: cell })),
      );

      expect(answers.map((res) => res.statusCode).sort()).toEqual([201, 409, 409, 409]);
      const refused = answers.filter((res) => res.statusCode === 409);
      expect(refused.map((res) => res.json().error.reason)).toEqual(Array(3).fill('cell_settled'));
    }
  });

  it('refuses a dismissed cell with 409', async () => {
    const cell = await unsettledCell(alice.id);
    await pool.query('UPDATE unsettled_cells SET dismissed_at = now() WHERE id = $1', [cell]);

    expect((await create({ ...valid, unsettledCellId: cell })).statusCode).toBe(409);
  });

  it("answers another user's cell with 404", async () => {
    const cell = await unsettledCell(bob.id);

    expect((await create({ ...valid, unsettledCellId: cell })).statusCode).toBe(404);
  });
});

describe('deleting a move leg', () => {
  it('answers a delete and a change sent at once on opposite legs', async () => {
    for (let round = 0; round < 15; round += 1) {
      const [out, into] = await moveLegs(round);

      const [changed, deleted] = await Promise.all([
        patch(out, { category: null, labels: [], counted: true }),
        app.inject({
          method: 'DELETE',
          url: `/api/records/${into}`,
          cookies: asAlice.cookies,
          headers: asAlice.headers,
        }),
      ]);

      expect(deleted.statusCode).toBe(204);
      expect([200, 404]).toContain(changed.statusCode);
    }
  });

  it('deletes both legs of the move', async () => {
    const [out] = await moveLegs();
    const { moveId } = (await getOne(out)).json();
    await create(valid);
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/records/${out}`,
      cookies: asAlice.cookies,
      headers: asAlice.headers,
    });
    expect(res.statusCode).toBe(204);
    const left = (await page()).items;
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ moveId: null });
    const moves = await pool.query('SELECT id FROM moves WHERE id = $1', [moveId]);
    expect(moves.rowCount).toBe(0);
  });
});

async function insert(
  userId: number,
  row: {
    day?: string | null;
    period?: string;
    amount?: number;
    currency?: string;
    direction?: string;
    note?: string | null;
    counted?: boolean;
  },
): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label, counted)
     VALUES ($1, $2, $3::date, $3::date + 30, $4, $5, $6, $7, $8) RETURNING id`,
    [
      userId,
      row.day ?? null,
      row.period ?? '2026-11-16',
      row.amount ?? 100,
      row.currency ?? 'UAH',
      row.direction ?? 'spend',
      row.note ?? null,
      row.counted ?? true,
    ],
  );
  return rows[0]!.id;
}

const idOf = async (payload: object): Promise<number> =>
  (await create({ ...valid, ...payload })).json<{ id: number }>().id;

async function idsOf(query: string, as: SignedIn = asAlice): Promise<number[]> {
  return (await page(query, as)).items.map((item) => item.id);
}

async function translate(userId: number, original: string, uk: string): Promise<void> {
  await pool.query('INSERT INTO text_translations (user_id, original, uk) VALUES ($1, $2, $3)', [
    userId,
    original,
    uk,
  ]);
}

describe('the Ukrainian text of a note', () => {
  const notes = async (as?: SignedIn) => (await page('', as)).items.map((item) => item.note);

  it('takes the place of the stored note, which never changes', async () => {
    await translate(alice.id, 'ЗЗ-хлеб', 'ЗЗ-хліб');
    const id = await idOf({ note: 'ЗЗ-хлеб' });

    expect(await notes()).toEqual(['ЗЗ-хліб']);
    expect((await getOne(id)).json<{ note: string }>().note).toBe('ЗЗ-хліб');
    const patched = await patch(id, { category: null, labels: ['ZZ-food'] });
    expect(patched.json<{ note: string }>().note).toBe('ЗЗ-хліб');
    const { rows } = await pool.query('SELECT label FROM records WHERE id = $1', [id]);
    expect(rows).toEqual([{ label: 'ЗЗ-хлеб' }]);
  });

  it('shows again on a record that is deleted and added once more', async () => {
    await translate(alice.id, 'ЗЗ-хлеб', 'ЗЗ-хліб');
    await insert(alice.id, { note: 'ЗЗ-хлеб' });
    await pool.query('DELETE FROM records');
    await insert(alice.id, { note: 'ЗЗ-хлеб' });

    expect(await notes()).toEqual(['ЗЗ-хліб']);
  });

  it('belongs to one user, and a note without one stays as it is', async () => {
    await translate(alice.id, 'ЗЗ-хлеб', 'ЗЗ-хліб');
    await insert(bob.id, { note: 'ЗЗ-хлеб' });
    await insert(alice.id, { note: 'ZZ-tea' });
    await insert(alice.id, { note: null });

    expect(await notes(await signIn(app, bob))).toEqual(['ЗЗ-хлеб']);
    expect(await notes()).toEqual([null, 'ZZ-tea']);
  });
});

describe('searching and filtering the list', () => {
  it('finds a text in the note and in a label, in any case, and only for the own user', async () => {
    const note = await idOf({ note: 'Morning Coffee' });
    const label = await idOf({ labels: ['Coffee beans'] });
    await idOf({ note: 'Tea' });
    await insert(bob.id, { note: 'coffee of bob' });

    expect((await idsOf('?q=coffee')).sort()).toEqual([note, label].sort());
    expect(await idsOf('?q=coffee', await signIn(app, bob))).toHaveLength(1);
  });

  it('also finds the categories whose shown name holds the text, one or several', async () => {
    const daily = await idOf({ category: 'daily' });
    const cafe = await idOf({ category: 'pot:Cafe' });
    const note = await idOf({ note: 'every day' });

    expect((await idsOf('?q=every&qc=daily')).sort()).toEqual([daily, note].sort());
    expect((await idsOf('?q=every&qc=daily&qc=pot%3ACafe')).sort()).toEqual(
      [daily, cafe, note].sort(),
    );
  });

  it('also finds the Ukrainian name of a label and of a category, in any case', async () => {
    const label = await idOf({ labels: ['ZZ-Fuel'] });
    const category = await idOf({ category: 'ZZ-Car' });
    await idOf({ labels: ['ZZ-Tea'], category: 'ZZ-Home' });
    await pool.query(`UPDATE tags SET name_uk = 'ЗЗ-Пальне для авто' WHERE name = 'ZZ-Fuel'`);
    await pool.query(`UPDATE categories SET name_uk = 'ЗЗ-Авто' WHERE name = 'ZZ-Car'`);

    expect((await idsOf(`?q=${encodeURIComponent('АВТО')}`)).sort()).toEqual(
      [label, category].sort(),
    );
  });

  it('finds a note by its stored text and by its Ukrainian one, in any case', async () => {
    await translate(alice.id, 'ЗЗ-хлеб', 'ЗЗ-хліб');
    const bread = await idOf({ note: 'ЗЗ-хлеб' });
    await idOf({ note: 'ЗЗ-сир' });
    await insert(bob.id, { note: 'ЗЗ-хлеб' });
    const asBob = await signIn(app, bob);

    expect(await idsOf(`?q=${encodeURIComponent('ХЛЕБ')}`)).toEqual([bread]);
    expect(await idsOf(`?q=${encodeURIComponent('ХЛІБ')}`)).toEqual([bread]);
    expect(await idsOf(`?q=${encodeURIComponent('ХЛІБ')}`, asBob)).toEqual([]);
  });

  it('reads the search signs of SQL as plain text', async () => {
    const percent = await idOf({ note: '100% cotton' });
    await idOf({ note: '1000 cotton' });
    const underscore = await idOf({ note: 'a_b' });
    await idOf({ note: 'axb' });
    const slash = await idOf({ note: 'c\\d' });

    expect(await idsOf('?q=100%25')).toEqual([percent]);
    expect(await idsOf('?q=a_b')).toEqual([underscore]);
    expect(await idsOf('?q=c%5Cd')).toEqual([slash]);
  });

  it('never matches a tag the import added for itself', async () => {
    await imported(alice.id, NOVEMBER, 'daily', ['daily', 'savings']);

    expect(await idsOf('?q=savings')).toEqual([]);
    expect(await idsOf('?label=savings')).toEqual([]);
    expect(await idsOf('?label=daily')).toEqual([]);
  });

  it('keeps one label in any spelling, or the records with none', async () => {
    const food = await idOf({ labels: ['Food', 'Bread'] });
    const none = await idOf({});

    expect(await idsOf('?label=food')).toEqual([food]);
    expect(await idsOf('?label=-')).toEqual([none]);
  });

  it('keeps one account, the counted or not counted, and the planned or done records', async () => {
    const bank = await storageOf(alice.id, 'Bank');
    const inBank = await idOf({ storageId: bank });
    const hidden = await idOf({ counted: false });
    const planned = await idOf({ direction: 'planned' });

    expect(await idsOf(`?account=${bank}`)).toEqual([inBank]);
    expect(await idsOf('?counted=no')).toEqual([hidden]);
    expect(await idsOf('?counted=yes')).not.toContain(hidden);
    expect(await idsOf('?planned=yes')).toEqual([planned]);
    expect(await idsOf('?planned=no')).not.toContain(planned);
  });

  it('splits deposits and withdraws by type and sign', async () => {
    const spend = await idOf({});
    const refund = await idOf({ amountMinor: -100 });
    const income = await idOf({ direction: 'income' });
    const planned = await idOf({ direction: 'planned' });
    const putIn = await idOf({ direction: 'transfer', category: 'savings:ZZ' });
    const takenOut = await idOf({ direction: 'transfer', category: 'savings:ZZ', amountMinor: -5 });

    expect((await idsOf('?flow=withdraw')).sort()).toEqual([spend, planned, takenOut].sort());
    expect((await idsOf('?flow=deposit')).sort()).toEqual([refund, income, putIn].sort());
  });

  it('keeps the periods that start in one year', async () => {
    const inYear = await insert(alice.id, { period: '2026-12-16' });
    await insert(alice.id, { period: '2027-01-16' });

    expect(await idsOf('?year=2026')).toEqual([inYear]);
  });

  it('lists by day inside a period, a record with no day last, and pages over equal days', async () => {
    const early = await insert(alice.id, { day: '2026-11-20' });
    const late = await insert(alice.id, { day: '2026-12-01' });
    const noDay = await insert(alice.id, {});
    const twins = [
      await insert(alice.id, { day: '2026-11-25' }),
      await insert(alice.id, { day: '2026-11-25' }),
      await insert(alice.id, { day: '2026-11-25' }),
    ];

    const seen: number[] = [];
    let cursor: string | null = null;
    do {
      const next: Page = await page(`?limit=2${cursor === null ? '' : `&cursor=${cursor}`}`);
      seen.push(...next.items.map((item) => item.id));
      cursor = next.nextCursor;
    } while (cursor !== null);

    expect(seen).toEqual([late, ...twins.toReversed(), early, noDay]);
  });

  it('refuses a cursor of the old shape as an invalid one', async () => {
    const old = Buffer.from(JSON.stringify({ d: '2026-11-16', i: 5 })).toString('base64url');

    const res = await list(`?cursor=${old}`);

    expect(res.statusCode).toBe(400);
    expect(res.json().error.reason).toBe('cursor_invalid');
  });

  it.each([
    '?q=',
    '?flow=up',
    '?counted=maybe',
    '?cameBack=maybe',
    '?planned=1',
    '?account=x',
    '?year=26',
    `?${Array.from({ length: 51 }, (_, i) => `qc=c${i}`).join('&')}`,
  ])('refuses %s with 400', async (query) => {
    expect((await list(query)).statusCode).toBe(400);
  });
});

function read(path: string, as: SignedIn = asAlice) {
  return app.inject({ method: 'GET', url: `/api/records/${path}`, cookies: as.cookies });
}

const NO_SUMS = {
  incomeMinor: 0,
  spendMinor: 0,
  savedMinor: 0,
  takenMinor: 0,
  setAsideMinor: 0,
  carriedMinor: 0,
  plannedMinor: 0,
};

describe('GET /api/records/summary', () => {
  it('answers each kind of sum per currency and never one sum over two', async () => {
    await insert(alice.id, { amount: 5000, direction: 'income' });
    await insert(alice.id, { amount: 1000 });
    await insert(alice.id, { amount: -200 });
    await insert(alice.id, { amount: 700, currency: 'USD' });
    await insert(alice.id, { amount: 300, direction: 'planned' });
    await insert(alice.id, { amount: 900, direction: 'carry_over' });
    await idOf({
      occurredOn: '2026-11-20',
      direction: 'transfer',
      category: 'savings:ZZ',
      amountMinor: 400,
    });
    await idOf({
      occurredOn: '2026-11-20',
      direction: 'transfer',
      category: 'savings:ZZ',
      amountMinor: -50,
    });
    await idOf({
      occurredOn: '2026-11-20',
      direction: 'transfer',
      category: 'mandatory',
      amountMinor: 60,
    });
    await insert(bob.id, { amount: 9999 });

    const res = await read('summary?period=2026-11-16');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      count: 9,
      totals: [
        {
          currency: 'UAH',
          incomeMinor: 5000,
          spendMinor: 800,
          savedMinor: 400,
          takenMinor: 50,
          setAsideMinor: 60,
          carriedMinor: 900,
          plannedMinor: 300,
        },
        { ...NO_SUMS, currency: 'USD', spendMinor: 700 },
      ],
    });
  });

  it('counts a record that is out of the totals and leaves it out of the sums', async () => {
    await idOf({ category: 'daily', amountMinor: 100 });
    await idOf({ category: 'daily', amountMinor: 40, counted: false });
    await idOf({ category: 'other', amountMinor: 7 });

    expect((await read('summary?category=daily')).json()).toEqual({
      count: 2,
      totals: [{ ...NO_SUMS, currency: 'UAH', spendMinor: 100 }],
    });
  });

  it('leaves the legs of a move out of the sums', async () => {
    await moveLegs();

    expect((await read('summary')).json()).toEqual({
      count: 2,
      totals: [{ ...NO_SUMS, currency: 'UAH' }],
    });
  });

  it('leaves the leg of a move out of the savings, whatever its category says', async () => {
    const [out, into] = await moveLegs();
    await patch(into, { category: 'savings:ZZ-car', labels: [], counted: true });
    await patch(out, { category: 'savings:ZZ-trip', labels: [], counted: true });

    expect((await read('summary')).json().totals).toEqual([{ ...NO_SUMS, currency: 'UAH' }]);
  });

  it('answers no lines for an empty list', async () => {
    expect((await read('summary?label=nothing')).json()).toEqual({ count: 0, totals: [] });
  });

  it('refuses a cursor and a limit, which a sum does not have', async () => {
    expect((await read('summary?limit=5')).statusCode).toBe(400);
  });
});

describe('GET /api/records/labels', () => {
  it('gives a record with two labels to both lines, and one line to the records with none', async () => {
    await idOf({ labels: ['Food', 'Bread'], amountMinor: 100 });
    await idOf({ labels: ['Food'], amountMinor: 50 });
    await idOf({ amountMinor: 20 });
    await insert(bob.id, { amount: 5 });

    const res = await read('labels');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      items: [
        { ...NO_SUMS, label: 'Food', currency: 'UAH', count: 2, spendMinor: 150 },
        { ...NO_SUMS, label: 'Bread', currency: 'UAH', count: 1, spendMinor: 100 },
        { ...NO_SUMS, label: null, currency: 'UAH', count: 1, spendMinor: 20 },
      ],
    });
  });

  it("never shows the import's own tags", async () => {
    await imported(alice.id, NOVEMBER, 'daily', ['daily', 'savings']);

    const { items } = (await read('labels?category=daily')).json<{
      items: { label: string | null }[];
    }>();

    expect(items.map((item) => item.label)).toEqual([null]);
  });

  it('keeps to the periods of one year', async () => {
    await insert(alice.id, { period: '2026-12-16', amount: 10 });
    await insert(alice.id, { period: '2027-01-16', amount: 90 });

    expect((await read('labels?year=2026')).json().items).toMatchObject([{ spendMinor: 10 }]);
  });
});

async function balanceOf(storageId: number): Promise<number | undefined> {
  const storages = await listStorages(pool, alice.id);
  return storages.find((storage) => storage.id === storageId)?.balances[0]?.amountMinor;
}

describe('a savings move and its account', () => {
  const putIn = { ...valid, direction: 'transfer', category: 'savings:Car', amountMinor: 3000 };

  it('names the account the money comes from, and gives it back when it is deleted', async () => {
    const bank = await storageOf(alice.id, 'Bank');
    await create({ ...valid, direction: 'income', amountMinor: 10000, storageId: bank });

    const res = await create({ ...putIn, storageId: bank });

    expect(res.statusCode).toBe(201);
    expect(await balanceOf(bank)).toBe(7000);
    const id = res.json<{ id: number }>().id;
    await app.inject({
      method: 'DELETE',
      url: `/api/records/${id}`,
      cookies: asAlice.cookies,
      headers: asAlice.headers,
    });
    expect(await balanceOf(bank)).toBe(10000);
  });

  it('counts the same in the savings with and without an account', async () => {
    const bank = await storageOf(alice.id, 'Bank');
    await create(putIn);
    await create({ ...putIn, storageId: bank });

    expect((await read('summary')).json().totals).toMatchObject([{ savedMinor: 6000 }]);
  });

  it('keeps the balances of the two legs of a move', async () => {
    const [from, to] = await moveLegs();
    const storages = [(await getOne(from)).json(), (await getOne(to)).json()];

    expect(await balanceOf(storages[0].storageId)).toBe(-100);
    expect(await balanceOf(storages[1].storageId)).toBe(100);
  });

  it('refuses an account on a transfer into a new category that is no saving, and stores no category', async () => {
    const bank = await storageOf(alice.id, 'Bank');

    const res = await create({ ...putIn, category: 'pot:ZZ-new', storageId: bank });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.reason).toBe('storage_needs_direction');
    const stored = await pool.query("SELECT 1 FROM categories WHERE name = 'pot:ZZ-new'");
    expect(stored.rowCount).toBe(0);
  });

  it('refuses an account on a transfer that is in no savings', async () => {
    const bank = await storageOf(alice.id, 'Bank');

    const res = await create({ ...putIn, category: 'daily', storageId: bank });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.reason).toBe('storage_needs_direction');
  });

  it('refuses to take a savings move with an account out of the savings', async () => {
    const bank = await storageOf(alice.id, 'Bank');
    const id = await idOf({ ...putIn, storageId: bank });

    const res = await patch(id, { category: 'daily', labels: [] });

    expect(res.json().error.reason).toBe('storage_needs_direction');
    expect((await getOne(id)).json()).toMatchObject({ category: 'savings:Car', storageId: bank });
  });
});

describe('correcting a saved record', () => {
  const same = { category: null, labels: [] };

  it('changes the amount, the day, the note and the account, and the balances follow', async () => {
    const bank = await storageOf(alice.id, 'Bank');
    const cash = await storageOf(alice.id, 'Cash');
    const id = await idOf({ storageId: bank, amountMinor: 500, note: 'old' });

    const res = await patch(id, {
      ...same,
      amountMinor: 700,
      occurredOn: '2026-04-20',
      note: ' new ',
      storageId: cash,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      amountMinor: 700,
      occurredOn: '2026-04-20',
      periodStart: '2026-04-16',
      periodEnd: '2026-05-15',
      note: 'new',
      storageId: cash,
      direction: 'spend',
    });
    expect(await balanceOf(bank)).toBeUndefined();
    expect(await balanceOf(cash)).toBe(-700);
  });

  it('clears the note and the account with null, and keeps what it does not name', async () => {
    const bank = await storageOf(alice.id, 'Bank');
    const id = await idOf({ storageId: bank, note: 'old' });

    expect((await patch(id, { ...same, amountMinor: 1 })).json()).toMatchObject({
      note: 'old',
      storageId: bank,
      occurredOn: '2026-03-14',
    });
    expect((await patch(id, { ...same, note: null, storageId: null })).json()).toMatchObject({
      note: null,
      storageId: null,
      amountMinor: 1,
    });
  });

  it('leaves a record from a sheet as it is, because the next import would undo the change', async () => {
    const id = await imported(alice.id, NOVEMBER, 'daily');
    expect((await page()).items).toMatchObject([{ id, fromSheet: true }]);

    const res = await patch(id, { category: 'daily', labels: [], amountMinor: 5 });

    expect(res.statusCode).toBe(409);
    expect(res.json().error.reason).toBe('sheet_record');
    expect((await getOne(id)).json()).toMatchObject({ amountMinor: 100, category: 'daily' });
    expect((await patch(id, same)).statusCode).toBe(200);
  });

  it('leaves one side of a move as it is, because the other side must match', async () => {
    const [leg] = await moveLegs();

    const res = await patch(leg, { ...same, occurredOn: '2026-03-02' });

    expect(res.statusCode).toBe(409);
    expect(res.json().error.reason).toBe('move_leg');
    expect((await getOne(leg)).json().occurredOn).toBe('2026-03-01');
  });

  it("answers 404 for another user's record and refuses another user's account", async () => {
    const bobs = await insert(bob.id, {});
    const bobsBank = await storageOf(bob.id, 'Bank');
    const own = await idOf({});

    expect((await patch(bobs, { ...same, amountMinor: 5 })).statusCode).toBe(404);
    expect((await patch(own, { ...same, storageId: bobsBank })).json().error.reason).toBe(
      'storage_unknown',
    );
  });

  it('refuses an account on a record that is only planned', async () => {
    const bank = await storageOf(alice.id, 'Bank');
    const id = await idOf({ direction: 'planned' });

    expect((await patch(id, { ...same, storageId: bank })).json().error.reason).toBe(
      'storage_needs_direction',
    );
  });

  it.each([{ amountMinor: 0 }, { occurredOn: '2026-02-30' }, { direction: 'income' }])(
    'refuses %j with 400',
    async (change) => {
      const id = await idOf({});
      expect((await patch(id, { ...same, ...change })).statusCode).toBe(400);
    },
  );
});

describe('the account of a record from a sheet', () => {
  const asStored = { category: 'daily', labels: [] };

  async function stored(id: number) {
    const { rows } = await pool.query(
      `SELECT storage_id, storage_basis, user_classified_at IS NOT NULL AS classified
         FROM records WHERE id = $1`,
      [id],
    );
    return rows[0];
  }

  async function guessed(): Promise<{ id: number; card: number }> {
    const card = await storageOf(alice.id, 'Card');
    const id = await imported(alice.id, NOVEMBER, 'daily');
    await pool.query(`UPDATE records SET storage_id = $2, storage_basis = 'guess' WHERE id = $1`, [
      id,
      card,
    ]);
    return { id, card };
  }

  it('says that an account is a guess', async () => {
    const { id, card } = await guessed();

    expect((await getOne(id)).json()).toMatchObject({ storageId: card, storageGuessed: true });
    await pool.query(`UPDATE records SET storage_basis = 'bank' WHERE id = $1`, [id]);
    expect((await getOne(id)).json()).toMatchObject({ storageId: card, storageGuessed: false });
  });

  it('takes a new account and nothing else, so the sheet keeps its labels', async () => {
    const { id } = await guessed();
    const cash = await storageOf(alice.id, 'Cash');

    const res = await patch(id, { ...asStored, storageId: cash });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      storageId: cash,
      storageGuessed: false,
      category: 'daily',
      labels: [],
    });
    expect(await stored(id)).toEqual({
      storage_id: cash,
      storage_basis: 'chosen',
      classified: false,
    });
    expect(await balanceOf(cash)).toBeUndefined();
  });

  it('marks the labels as the user own when one changes beside the account', async () => {
    const { id, card } = await guessed();

    await patch(id, { ...asStored, labels: ['ZZ-new'], storageId: card });

    expect(await stored(id)).toEqual({
      storage_id: card,
      storage_basis: 'chosen',
      classified: true,
    });
  });

  it('remembers that the user wants no account', async () => {
    const { id } = await guessed();

    const res = await patch(id, { ...asStored, storageId: null });

    expect(res.json()).toMatchObject({ storageId: null, storageGuessed: false });
    expect(await stored(id)).toEqual({
      storage_id: null,
      storage_basis: 'cleared',
      classified: false,
    });
  });

  it('refuses the note and a saving beside the account, and any account where a saving paid', async () => {
    const { id, card } = await guessed();
    const saving = await savingFor(alice.id, 'savings:ZZ');
    const paidBySaving = await imported(alice.id, NOVEMBER, 'daily');
    await pool.query(
      `UPDATE records SET saving_id = (SELECT id FROM categories WHERE name = $2) WHERE id = $1`,
      [paidBySaving, saving],
    );

    for (const [record, change] of [
      [id, { storageId: card, note: 'ZZ-new' }],
      [id, { storageId: null, saving }],
      [paidBySaving, { storageId: card }],
    ] as const) {
      const res = await patch(record, { ...asStored, ...change });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.reason).toBe('sheet_record');
    }
    expect(await stored(id)).toMatchObject({ storage_id: card, storage_basis: 'guess' });
  });

  it("refuses another user's account", async () => {
    const { id } = await guessed();

    const res = await patch(id, { ...asStored, storageId: await storageOf(bob.id, 'Bank') });

    expect(res.json().error.reason).toBe('storage_unknown');
  });

  it('moves the balance for a bill that was paid in the app', async () => {
    const id = await imported(alice.id, NOVEMBER, 'mandatory');
    await pool.query(`UPDATE records SET paid_on = '2026-11-20' WHERE id = $1`, [id]);
    const cash = await storageOf(alice.id, 'Cash');

    await patch(id, { category: 'mandatory', labels: [], storageId: cash });

    expect(await stored(id)).toMatchObject({ storage_id: cash, storage_basis: null });
    expect(await balanceOf(cash)).toBe(-100);
  });

  it('forgets the account of a bank record that a saving paid', async () => {
    const card = await storageOf(alice.id, 'Card');
    const saving = await savingFor(alice.id, 'savings:ZZ');
    const id = await idOf({ storageId: card });
    await pool.query(`UPDATE records SET bank_ref = 'zz-1', storage_basis = 'bank' WHERE id = $1`, [
      id,
    ]);

    const res = await patch(id, { category: null, labels: [], storageId: null, saving });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ saving });
    expect(await stored(id)).toMatchObject({ storage_id: null, storage_basis: null });
  });
});

async function savingFor(userId: number, name: string): Promise<string> {
  await pool.query('INSERT INTO categories (user_id, name) VALUES ($1, $2)', [userId, name]);
  return name;
}

describe('the saving that a spend was paid from', () => {
  const none = { category: null, labels: [] };

  it('stores the saving a spend was paid from, and its own category', async () => {
    const saving = await savingFor(alice.id, 'savings:ЗЗ-Відпустка');

    const res = await create({ ...valid, category: 'ZZ-food', saving: 'SAVINGS:зз-відпустка' });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ category: 'ZZ-food', saving, storageId: null });
    expect((await getOne(res.json().id)).json()).toMatchObject({ category: 'ZZ-food', saving });
  });

  it('takes a spend whose own category is the saving that paid it', async () => {
    const saving = await savingFor(alice.id, 'savings:ZZ');

    expect((await create({ ...valid, category: saving, saving })).json()).toMatchObject({
      category: saving,
      saving,
    });
  });

  it.each([
    ['an income', { direction: 'income' }],
    ['a planned record', { direction: 'planned' }],
    ['a savings move', { direction: 'transfer', category: 'savings:ZZ' }],
    ['a spend in another saving', { category: 'savings:ZZ-other' }],
  ])('refuses a saving on %s', async (_, record) => {
    const saving = await savingFor(alice.id, 'savings:ZZ');

    const res = await create({ ...valid, ...record, saving });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.reason).toBe('saving_needs_spend');
    expect((await page()).items).toEqual([]);
  });

  it('refuses an account and a saving together, because one place paid', async () => {
    const bank = await storageOf(alice.id, 'Bank');
    const saving = await savingFor(alice.id, 'savings:ZZ');

    const res = await create({ ...valid, storageId: bank, saving });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.reason).toBe('saving_needs_spend');
  });

  it("refuses an unknown name, a list that is no saving and another user's saving", async () => {
    await savingFor(alice.id, 'pot:ZZ');
    await savingFor(bob.id, 'savings:ZZ-bob');

    for (const saving of ['savings:ZZ-none', 'pot:ZZ', 'savings:ZZ-bob']) {
      const res = await create({ ...valid, saving });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.reason).toBe('saving_unknown');
    }
  });

  it('swaps an account for a saving and back in one change, and clears it with null', async () => {
    const bank = await storageOf(alice.id, 'Bank');
    const saving = await savingFor(alice.id, 'savings:ZZ');
    const id = await idOf({ storageId: bank });

    expect((await patch(id, { ...none, storageId: null, saving })).json()).toMatchObject({
      storageId: null,
      saving,
    });
    expect((await patch(id, { ...none, amountMinor: 5 })).json()).toMatchObject({ saving });
    expect((await patch(id, { ...none, storageId: bank, saving: null })).json()).toMatchObject({
      storageId: bank,
      saving: null,
    });
    await patch(id, { ...none, storageId: null, saving });
    expect((await patch(id, { ...none, saving: null })).json()).toMatchObject({ saving: null });
  });

  it('judges a change by what the record becomes, never one field at a time', async () => {
    const bank = await storageOf(alice.id, 'Bank');
    const saving = await savingFor(alice.id, 'savings:ZZ');
    const inBank = await idOf({ storageId: bank });
    const fromSaving = await idOf({ saving });

    for (const [id, change] of [
      [inBank, { ...none, saving }],
      [fromSaving, { ...none, storageId: bank }],
      [fromSaving, { ...none, category: 'savings:ZZ-other' }],
    ] as const) {
      const res = await patch(id, change);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.reason).toBe('saving_needs_spend');
    }
    expect((await getOne(inBank)).json()).toMatchObject({ storageId: bank, saving: null });
    expect((await getOne(fromSaving)).json()).toMatchObject({ category: null, saving });
  });

  it('leaves the saving of a record from a sheet as it is', async () => {
    const saving = await savingFor(alice.id, 'savings:ZZ');
    const id = await imported(alice.id, NOVEMBER, 'daily');

    const res = await patch(id, { category: 'daily', labels: [], saving });

    expect(res.statusCode).toBe(409);
    expect(res.json().error.reason).toBe('sheet_record');
  });

  it('lists the spends of a saving beside its own records', async () => {
    const saving = await savingFor(alice.id, 'savings:ZZ');
    const paid = await idOf({ category: 'ZZ-food', saving });
    const both = await idOf({ category: saving, saving });
    const putIn = await idOf({ direction: 'transfer', category: saving });
    await idOf({ category: 'ZZ-food' });

    const found = await idsOf(`?category=${encodeURIComponent(saving)}`);

    expect(found.sort()).toEqual([paid, both, putIn].sort());
  });
});
