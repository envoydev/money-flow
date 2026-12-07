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
  await migrate(pool, { upTo: 4 });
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
      periodStart: '2026-03-14',
      periodEnd: '2026-03-14',
      amountMinor: 12345,
      currency: 'UAH',
      direction: 'spend',
      label: 'groceries',
      storageId: null,
      moveId: null,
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
    for (const day of ['2026-01-01', '2026-01-02', '2026-01-03'])
      await create({ ...valid, occurredOn: day });
    const first = await page('?limit=2');
    expect(first.items.map((r) => r.periodStart)).toEqual(['2026-01-03', '2026-01-02']);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = await page(`?limit=2&cursor=${first.nextCursor}`);
    expect(second.items.map((r) => r.periodStart)).toEqual(['2026-01-01']);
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
    expect(first.items.map((r) => r.periodStart)).toEqual(['2026-05-20']);
    const second = await page(`?limit=1&cursor=${first.nextCursor}`);
    expect(second.items).toMatchObject([{ occurredOn: null, periodStart: '2026-05-01' }]);
    const third = await page(`?limit=1&cursor=${second.nextCursor}`);
    expect(third.items.map((r) => r.periodStart)).toEqual(['2026-04-30']);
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

describe('the month filter', () => {
  it('returns only the records of that month and pages inside it', async () => {
    for (const day of ['2026-02-28', '2026-03-01', '2026-03-15', '2026-03-31', '2026-04-01'])
      await create({ ...valid, occurredOn: day });
    const first = await page('?month=2026-03&limit=2');
    expect(first.items.map((r) => r.periodStart)).toEqual(['2026-03-31', '2026-03-15']);
    const second = await page(`?month=2026-03&limit=2&cursor=${first.nextCursor}`);
    expect(second.items.map((r) => r.periodStart)).toEqual(['2026-03-01']);
    expect(second.nextCursor).toBeNull();
  });

  it('crosses the year end', async () => {
    await create({ ...valid, occurredOn: '2026-12-31' });
    await create({ ...valid, occurredOn: '2027-01-01' });
    expect((await page('?month=2026-12')).items.map((r) => r.periodStart)).toEqual(['2026-12-31']);
  });

  it.each(['2026-13', '2026-00', '2026-3', '26-03', 'march'])(
    'refuses month %s with 400',
    async (month) => {
      expect((await list(`?month=${month}`)).statusCode).toBe(400);
    },
  );
});

describe('deleting a move leg', () => {
  it('deletes both legs of the move', async () => {
    const bank = await storageOf(alice.id, 'Bank');
    const vault = await storageOf(alice.id, 'Vault');
    const { rows } = await pool.query<{ id: number }>(
      'INSERT INTO moves (user_id) VALUES ($1) RETURNING id',
      [alice.id],
    );
    const moveId = rows[0]?.id;
    const legs = await pool.query<{ id: number }>(
      `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, storage_id, move_id)
       VALUES ($1, '2026-03-01', '2026-03-01', '2026-03-01', -100, 'UAH', 'transfer', $2, $4),
              ($1, '2026-03-01', '2026-03-01', '2026-03-01', 100, 'UAH', 'transfer', $3, $4)
       RETURNING id`,
      [alice.id, bank, vault, moveId],
    );
    await create(valid);
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/records/${legs.rows[0]?.id}`,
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
