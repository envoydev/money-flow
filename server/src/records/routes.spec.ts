import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { signIn, type SignedIn } from '../../test/session.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { authPlugin } from '../auth/routes.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { recordsPlugin } from './routes.ts';

interface Page {
  items: { id: number; occurredOn: string | null; periodStart: string; label: string | null }[];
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
    const res = await create({ ...valid, label: 'groceries' });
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
      label: 'groceries',
      storageId: null,
      moveId: null,
      unsettledCellId: null,
      category: null,
      labels: [],
      counted: true,
      createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/),
    });
    expect((await page()).items).toEqual([created]);
  });

  it('round-trips a negative amount', async () => {
    const res = await create({ ...valid, amountMinor: -1230 });
    expect(res.json().amountMinor).toBe(-1230);
  });

  it('trims the label and stores a blank one as null', async () => {
    expect((await create({ ...valid, label: '  rent  ' })).json().label).toBe('rent');
    expect((await create({ ...valid, label: '   ' })).json().label).toBeNull();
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
    ['a label over 200 characters', { ...valid, label: 'x'.repeat(201) }],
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

  it('lists one period, and one block in it, with the period and category filters', async () => {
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

describe('blocks and labels', () => {
  it('creates a record with a block and labels', async () => {
    const res = await create({ ...valid, category: 'ZZ-daily', labels: ['ZZ-food', 'ZZ-bread'] });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ category: 'ZZ-daily', labels: ['ZZ-bread', 'ZZ-food'] });
  });

  it('leaves out the label that repeats the block', async () => {
    const id = await imported(alice.id, NOVEMBER, 'ZZ-daily', ['ZZ-daily', 'ZZ-food']);

    expect((await getOne(id)).json()).toMatchObject({ category: 'ZZ-daily', labels: ['ZZ-food'] });
  });

  it('changes the block and every label of an imported record', async () => {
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
    ['an extra property', { category: null, labels: [], amountMinor: 5 }],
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

  it('hides the tag named like its category in any spelling, and shows other labels', async () => {
    const own = await imported(alice.id, NOVEMBER, 'ZZ-Car', ['ZZ-Car']);
    const daily = await imported(alice.id, NOVEMBER, 'daily', ['daily', 'subscriptions']);
    const elsewhere = await imported(alice.id, NOVEMBER, 'daily', ['ZZ-Car']);

    expect((await getOne(own)).json().labels).toEqual([]);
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
