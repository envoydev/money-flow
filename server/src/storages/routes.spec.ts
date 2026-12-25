import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { signIn, type SignedIn } from '../../test/session.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { authPlugin } from '../auth/routes.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { storagesPlugin } from './routes.ts';

interface StorageBody {
  id: number;
  name: string;
  kind: string;
  archived: boolean;
  balances: { currency: string; amountMinor: number; asOf: string | null; fromBank: boolean }[];
}

const pool = createTestPool();
let app: FastifyInstance;
let alice: TestUser;
let bob: TestUser;
let asAlice: SignedIn;
let asBob: SignedIn;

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
  await app.register(storagesPlugin, { pool });
  await app.ready();
  asAlice = await signIn(app, alice);
  asBob = await signIn(app, bob);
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
    url: '/api/storages',
    payload,
    cookies: as.cookies,
    headers: as.headers,
  });
}

async function list(as: SignedIn = asAlice, today?: string): Promise<StorageBody[]> {
  const url = today === undefined ? '/api/storages' : `/api/storages?today=${today}`;
  const res = await app.inject({ method: 'GET', url, cookies: as.cookies });
  expect(res.statusCode).toBe(200);
  return res.json<{ items: StorageBody[] }>().items;
}

async function addRecord(
  userId: number,
  storageId: number,
  direction: string,
  amountMinor: number,
  currency = 'UAH',
  counted = true,
  moveId: number | null = null,
): Promise<void> {
  await pool.query(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, storage_id, counted, move_id)
     VALUES ($1, '2026-03-01', '2026-03-01', '2026-03-01', $2, $3, $4, $5, $6, $7)`,
    [userId, amountMinor, currency, direction, storageId, counted, moveId],
  );
}

async function addMoveLeg(
  userId: number,
  storageId: number,
  amountMinor: number,
  currency = 'UAH',
): Promise<void> {
  const { rows } = await pool.query<{ id: number }>(
    'INSERT INTO moves (user_id) VALUES ($1) RETURNING id',
    [userId],
  );
  await addRecord(userId, storageId, 'transfer', amountMinor, currency, false, rows[0]!.id);
}

/** A balance whose start amount has no day. */
function undated(currency: string, amountMinor: number) {
  return { currency, amountMinor, asOf: null, fromBank: false };
}

describe('POST /api/storages', () => {
  it('creates a storage with its opening balances', async () => {
    const res = await create({
      name: '  Home vault ',
      kind: 'vault',
      openings: [
        { currency: 'USD', amountMinor: 50000 },
        { currency: 'UAH', amountMinor: 120000 },
      ],
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      id: expect.any(Number),
      name: 'Home vault',
      kind: 'vault',
      archived: false,
      balances: [undated('UAH', 120000), undated('USD', 50000)],
    });
  });

  it('lists a storage made with no openings with no balances', async () => {
    expect((await create({ name: 'Wallet', kind: 'wallet' })).statusCode).toBe(201);
    expect(await list()).toEqual([
      { id: expect.any(Number), name: 'Wallet', kind: 'wallet', archived: false, balances: [] },
    ]);
  });

  it('answers a second storage of the same name with 409 conflict', async () => {
    await create({ name: 'Bank', kind: 'bank_account' });
    const res = await create({ name: 'Bank', kind: 'other' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('conflict');
  });

  it('lets another user use the same name', async () => {
    await create({ name: 'Bank', kind: 'bank_account' });
    expect((await create({ name: 'Bank', kind: 'bank_account' }, asBob)).statusCode).toBe(201);
  });

  it('refuses an unknown opening currency and writes no storage', async () => {
    const res = await create({
      name: 'Bank',
      kind: 'bank_account',
      openings: [{ currency: 'GBP', amountMinor: 100 }],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('Unknown currency.');
    expect(await list()).toEqual([]);
  });

  it.each([
    ['an empty name', { name: '   ', kind: 'wallet' }],
    ['a name over 100 characters', { name: 'x'.repeat(101), kind: 'wallet' }],
    ['an unknown kind', { name: 'Bank', kind: 'piggy' }],
    ['an extra property', { name: 'Bank', kind: 'wallet', userId: 2 }],
    [
      'a zero opening',
      { name: 'Bank', kind: 'wallet', openings: [{ currency: 'UAH', amountMinor: 0 }] },
    ],
    [
      'an opening past 15 digits',
      {
        name: 'Bank',
        kind: 'wallet',
        openings: [{ currency: 'UAH', amountMinor: 1_000_000_000_000_000 }],
      },
    ],
    [
      'one currency twice',
      {
        name: 'Bank',
        kind: 'wallet',
        openings: [
          { currency: 'UAH', amountMinor: 1 },
          { currency: 'UAH', amountMinor: 2 },
        ],
      },
    ],
    [
      'eleven openings',
      {
        name: 'Bank',
        kind: 'wallet',
        openings: Array.from({ length: 11 }, () => ({ currency: 'UAH', amountMinor: 1 })),
      },
    ],
  ])('refuses %s with 400', async (_name, payload) => {
    const res = await create(payload);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
  });

  it('refuses the 101st storage', async () => {
    await pool.query(
      `INSERT INTO storages (user_id, name, kind)
       SELECT $1, 'ZZ-' || n, 'other' FROM generate_series(1, 100) AS n`,
      [alice.id],
    );
    const res = await create({ name: 'One too many', kind: 'other' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
  });

  it('counts a storage that another request is still saving', async () => {
    const addStorages = `INSERT INTO storages (user_id, name, kind)
      SELECT $1, 'ZZ-' || n, 'other' FROM generate_series($2::int, $3::int) AS n`;
    await pool.query(addStorages, [alice.id, 1, 99]);
    const other = await pool.connect();
    try {
      await other.query('BEGIN');
      await other.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [alice.id]);
      await other.query(addStorages, [alice.id, 100, 100]);
      const late = create({ name: 'ZZ-late', kind: 'other' });
      await vi.waitFor(async () => {
        const { rowCount } = await pool.query(
          `SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        expect(rowCount).toBe(1);
      });
      await other.query('COMMIT');

      expect((await late).json().error.reason).toBe('storages_full');
    } finally {
      other.release();
    }
  });

  it('answers 401 without a session', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/storages',
      payload: { name: 'Bank', kind: 'wallet' },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('GET /api/storages', () => {
  it('computes each balance from the opening, incomes, spends and move legs', async () => {
    const bank = (
      await create({
        name: 'Bank',
        kind: 'bank_account',
        openings: [{ currency: 'UAH', amountMinor: 100000 }],
      })
    ).json<StorageBody>().id;
    await addRecord(alice.id, bank, 'income', 50000);
    await addRecord(alice.id, bank, 'spend', 20000);
    await addRecord(alice.id, bank, 'spend', -1000);
    await addMoveLeg(alice.id, bank, -30000);
    await addMoveLeg(alice.id, bank, 2400, 'USD');
    expect(await list()).toEqual([
      {
        id: bank,
        name: 'Bank',
        kind: 'bank_account',
        archived: false,
        balances: [undated('UAH', 101000), undated('USD', 2400)],
      },
    ]);
  });

  it('keeps a record that is not counted in the balance, because the money did move', async () => {
    const id = await createdId({
      name: 'Bank',
      kind: 'bank_account',
      openings: [{ currency: 'UAH', amountMinor: 100000 }],
    });
    await addRecord(alice.id, id, 'spend', 20000);
    await addRecord(alice.id, id, 'spend', 5000, 'UAH', false);

    expect((await list())[0]!.balances).toEqual([undated('UAH', 75000)]);
  });

  it('leaves an account that was filled in later out of the balance', async () => {
    const id = await createdId({
      name: 'Bank',
      kind: 'bank_account',
      openings: [{ currency: 'UAH', amountMinor: 10000 }],
    });
    for (const basis of ['bank', 'guess', 'chosen']) {
      await addRecord(alice.id, id, 'spend', 5000);
      await pool.query(
        'UPDATE records SET storage_basis = $1 WHERE id = (SELECT max(id) FROM records)',
        [basis],
      );
    }
    await addRecord(alice.id, id, 'spend', 1000);

    expect((await list())[0]!.balances).toEqual([undated('UAH', 9000)]);
  });

  it('takes money put into savings out of the account, and gives money taken out back to it', async () => {
    const bank = await createdId({
      name: 'Bank',
      kind: 'bank_account',
      openings: [{ currency: 'UAH', amountMinor: 10000 }],
    });
    await addRecord(alice.id, bank, 'transfer', 3000);
    expect((await list())[0]?.balances).toEqual([undated('UAH', 7000)]);

    await addRecord(alice.id, bank, 'transfer', -500);

    expect((await list())[0]?.balances).toEqual([undated('UAH', 7500)]);
  });

  it('orders storages by name', async () => {
    await create({ name: 'Wallet', kind: 'wallet' });
    await create({ name: 'Bank', kind: 'bank_account' });
    expect((await list()).map((s) => s.name)).toEqual(['Bank', 'Wallet']);
  });

  it("never shows another user's storages", async () => {
    await create({ name: 'Bank', kind: 'bank_account' });
    expect(await list(asBob)).toEqual([]);
  });

  it('answers 401 without a session', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/storages' })).statusCode).toBe(401);
  });
});

/** A record of 2026 that the user typed, on a UAH account. */
async function addOn(
  storageId: number,
  occurredOn: string,
  amountMinor: number,
  { paidOn = null, basis = null }: { paidOn?: string | null; basis?: string | null } = {},
): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency,
                          direction, storage_id, paid_on, storage_basis)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', $3, 'UAH', 'spend', $4, $5, $6)
     RETURNING id`,
    [alice.id, occurredOn, amountMinor, storageId, paidOn, basis],
  );
  return rows[0]!.id;
}

function setBalance(id: number, body: object, as: SignedIn = asAlice) {
  return app.inject({
    method: 'PUT',
    url: `/api/storages/${id}/balance`,
    payload: { currency: 'UAH', amountMinor: 5000, today: '2026-03-10', ...body },
    cookies: as.cookies,
    headers: as.headers,
  });
}

async function amountOf(id: number, today?: string): Promise<number | undefined> {
  const storage = (await list(asAlice, today)).find((one) => one.id === id);
  return storage?.balances[0]?.amountMinor;
}

describe('GET /api/storages with a start amount that has a day', () => {
  let card: number;

  beforeEach(async () => {
    card = await createdId({ name: 'ZZ-card', kind: 'bank_account' });
  });

  function open(amountMinor: number, asOf: string | null, fromBank: boolean, currency = 'UAH') {
    return pool.query(
      `INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor, as_of, from_bank)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [alice.id, card, currency, amountMinor, asOf, fromBank],
    );
  }

  async function spendOnThreeDays() {
    await addOn(card, '2026-03-09', 1000);
    await addOn(card, '2026-03-10', 500);
    await addOn(card, '2026-03-11', 200);
  }

  it('takes only the records after the day off an amount of the bank', async () => {
    await open(10000, '2026-03-09', true);
    await spendOnThreeDays();

    expect((await list())[0]!.balances).toEqual([
      { currency: 'UAH', amountMinor: 9300, asOf: '2026-03-09', fromBank: true },
    ]);
  });

  it('takes the records of the day itself off an amount of the user', async () => {
    await open(10000, '2026-03-10', false);
    await spendOnThreeDays();

    expect(await amountOf(card)).toBe(9300);
  });

  it('takes all records off an amount with no day', async () => {
    await open(10000, null, false);
    await spendOnThreeDays();

    expect(await amountOf(card, '2026-03-09')).toBe(8300);
  });

  it('counts a bill on the day it was paid', async () => {
    await open(10000, '2026-03-09', true);
    await addOn(card, '2026-03-09', 700, { paidOn: '2026-03-11' });

    expect(await amountOf(card, '2026-03-10')).toBe(10000);
    expect(await amountOf(card, '2026-03-11')).toBe(9300);
  });

  it('lets a record of a later day wait for its day', async () => {
    await open(10000, '2026-03-09', true);
    await spendOnThreeDays();

    expect(await amountOf(card, '2026-03-10')).toBe(9500);
  });

  it('lists a balance of 0, and keeps the day of each currency', async () => {
    await open(0, '2026-03-09', true);
    await open(300, '2026-03-05', false, 'USD');

    expect((await list())[0]!.balances).toEqual([
      { currency: 'UAH', amountMinor: 0, asOf: '2026-03-09', fromBank: true },
      { currency: 'USD', amountMinor: 300, asOf: '2026-03-05', fromBank: false },
    ]);
  });

  it.each(['bank', 'guess', 'chosen'])('moves nothing by an account named by %s', async (basis) => {
    await open(10000, '2026-03-09', true);
    await addOn(card, '2026-03-11', 700, { basis });

    expect(await amountOf(card)).toBe(10000);
  });

  it('refuses a day that is not in the calendar', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/storages?today=2026-02-30',
      cookies: asAlice.cookies,
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.reason).toBe('not_a_day');
  });
});

describe('PUT /api/storages/:id/balance', () => {
  const today = '2026-03-10';
  let wallet: number;

  beforeEach(async () => {
    wallet = await createdId({ name: 'ZZ-wallet', kind: 'wallet' });
  });

  it('shows the counted sum, and takes a later spend of the day off it', async () => {
    await addOn(wallet, today, 1000);

    expect((await setBalance(wallet, {})).statusCode).toBe(204);
    expect((await list(asAlice, today))[0]!.balances).toEqual([
      { currency: 'UAH', amountMinor: 5000, asOf: today, fromBank: false },
    ]);

    await addOn(wallet, today, 500);
    expect(await amountOf(wallet, today)).toBe(4500);
  });

  it('shows the same after the same count again', async () => {
    await addOn(wallet, today, 1000);
    await setBalance(wallet, {});
    await setBalance(wallet, {});

    expect(await amountOf(wallet, today)).toBe(5000);
  });

  it('does not change by a spend of an earlier day that is typed later', async () => {
    await setBalance(wallet, {});
    await addOn(wallet, '2026-03-09', 700);

    expect(await amountOf(wallet, today)).toBe(5000);
  });

  it('leaves a spend that waits for tomorrow out of the count of today', async () => {
    await addOn(wallet, '2026-03-11', 700);
    await setBalance(wallet, {});

    expect(await amountOf(wallet, today)).toBe(5000);
    expect(await amountOf(wallet, '2026-03-11')).toBe(4300);
  });

  it('goes up when a spend of today is deleted, and a new count sets it right', async () => {
    const spend = await addOn(wallet, today, 1000);
    await setBalance(wallet, {});
    await pool.query('DELETE FROM records WHERE id = $1', [spend]);
    expect(await amountOf(wallet, today)).toBe(6000);

    await setBalance(wallet, {});
    expect(await amountOf(wallet, today)).toBe(5000);
  });

  it('takes the place of an amount of the bank', async () => {
    await pool.query(
      `INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor, as_of, from_bank)
       VALUES ($1, $2, 'UAH', 900, '2026-03-09', TRUE)`,
      [alice.id, wallet],
    );

    await setBalance(wallet, {});

    expect((await list(asAlice, today))[0]!.balances).toEqual([
      { currency: 'UAH', amountMinor: 5000, asOf: today, fromBank: false },
    ]);
  });

  it.each([0, -2500])('keeps a count of %i', async (amountMinor) => {
    expect((await setBalance(wallet, { amountMinor })).statusCode).toBe(204);

    expect(await amountOf(wallet, today)).toBe(amountMinor);
  });

  it("answers 404 for another user's storage and keeps its balance", async () => {
    await setBalance(wallet, {});

    const res = await setBalance(wallet, { amountMinor: 1 }, asBob);

    expect(res.statusCode).toBe(404);
    expect(res.json().error.reason).toBe('storage_missing');
    expect(await amountOf(wallet, today)).toBe(5000);
    expect((await setBalance(999999, {})).statusCode).toBe(404);
  });

  it.each([
    ['an unknown currency', { currency: 'ZZZ' }, 'currency_unknown'],
    ['a day that is not in the calendar', { today: '2026-02-30' }, 'not_a_day'],
  ])('refuses %s and saves nothing', async (_what, body, reason) => {
    const res = await setBalance(wallet, body);

    expect(res.statusCode).toBe(400);
    expect(res.json().error.reason).toBe(reason);
    expect((await list())[0]!.balances).toEqual([]);
  });

  it.each([[{ amountMinor: 1.5 }], [{ amountMinor: 1e15 }], [{ amountMinor: '5' }]])(
    'refuses the amount in %j',
    async (body) => {
      expect((await setBalance(wallet, body)).statusCode).toBe(400);
    },
  );

  it('answers 401 without a session', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: `/api/storages/${wallet}/balance`,
      payload: { currency: 'UAH', amountMinor: 1, today },
    });

    expect(res.statusCode).toBe(401);
  });
});

function rename(id: number | string, payload: object, as: SignedIn = asAlice) {
  return app.inject({
    method: 'PATCH',
    url: `/api/storages/${id}`,
    payload,
    cookies: as.cookies,
    headers: as.headers,
  });
}

function remove(id: number | string, as: SignedIn = asAlice) {
  return app.inject({
    method: 'DELETE',
    url: `/api/storages/${id}`,
    cookies: as.cookies,
    headers: as.headers,
  });
}

async function createdId(payload: object, as: SignedIn = asAlice): Promise<number> {
  const res = await create(payload, as);
  expect(res.statusCode).toBe(201);
  return res.json<StorageBody>().id;
}

describe('PATCH /api/storages/:id', () => {
  it('renames a storage and keeps its kind and balances', async () => {
    const id = await createdId({
      name: 'Vualt',
      kind: 'vault',
      openings: [{ currency: 'UAH', amountMinor: 5000 }],
    });
    const res = await rename(id, { name: '  Vault  ' });
    expect(res.statusCode).toBe(204);
    expect(await list()).toEqual([
      {
        id,
        name: 'Vault',
        kind: 'vault',
        archived: false,
        balances: [undated('UAH', 5000)],
      },
    ]);
  });

  it('answers 409 conflict when another storage has the name', async () => {
    await createdId({ name: 'Bank', kind: 'bank_account' });
    const id = await createdId({ name: 'Wallet', kind: 'wallet' });
    const res = await rename(id, { name: 'Bank' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toEqual({
      code: 'conflict',
      message: 'A storage with this name already exists.',
      reason: 'storage_name_taken',
    });
    expect((await list()).map((s) => s.name)).toEqual(['Bank', 'Wallet']);
  });

  it('accepts the current name unchanged', async () => {
    const id = await createdId({ name: 'Bank', kind: 'bank_account' });
    expect((await rename(id, { name: 'Bank' })).statusCode).toBe(204);
  });

  it('refuses a blank name', async () => {
    const id = await createdId({ name: 'Bank', kind: 'bank_account' });
    const res = await rename(id, { name: '   ' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
    expect((await list()).map((s) => s.name)).toEqual(['Bank']);
  });

  it('refuses a body with fields other than the name and the archive flag', async () => {
    const id = await createdId({ name: 'Bank', kind: 'bank_account' });
    expect((await rename(id, { name: 'Bank 2', kind: 'vault' })).statusCode).toBe(400);
  });

  it('refuses an empty body', async () => {
    const id = await createdId({ name: 'Bank', kind: 'bank_account' });
    expect((await rename(id, {})).statusCode).toBe(400);
  });

  it('archives a storage and keeps its name and balances', async () => {
    const id = await createdId({
      name: 'Old bank',
      kind: 'bank_account',
      openings: [{ currency: 'UAH', amountMinor: 700 }],
    });
    expect((await rename(id, { archived: true })).statusCode).toBe(204);
    expect(await list()).toEqual([
      {
        id,
        name: 'Old bank',
        kind: 'bank_account',
        archived: true,
        balances: [undated('UAH', 700)],
      },
    ]);
  });

  it('restores an archived storage', async () => {
    const id = await createdId({ name: 'Old bank', kind: 'bank_account' });
    await rename(id, { archived: true });
    expect((await rename(id, { archived: false })).statusCode).toBe(204);
    expect((await list())[0]?.archived).toBe(false);
  });

  it('renames and archives in one call', async () => {
    const id = await createdId({ name: 'Old bank', kind: 'bank_account' });
    expect((await rename(id, { name: 'Closed bank', archived: true })).statusCode).toBe(204);
    expect(await list()).toEqual([
      { id, name: 'Closed bank', kind: 'bank_account', archived: true, balances: [] },
    ]);
  });

  it("answers 404 for another user's storage and leaves it unchanged", async () => {
    const id = await createdId({ name: 'Bank', kind: 'bank_account' });
    const res = await rename(id, { name: 'Mine' }, asBob);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
    expect((await list()).map((s) => s.name)).toEqual(['Bank']);
  });

  it('answers 400 for an id that is not a number', async () => {
    expect((await rename('abc', { name: 'Bank' })).statusCode).toBe(400);
  });

  it('answers 401 without a session', async () => {
    const id = await createdId({ name: 'Bank', kind: 'bank_account' });
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/storages/${id}`,
      payload: { name: 'Vault' },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('DELETE /api/storages/:id', () => {
  it('deletes a storage and its opening amounts', async () => {
    const id = await createdId({
      name: 'Test',
      kind: 'other',
      openings: [{ currency: 'UAH', amountMinor: 100 }],
    });
    expect((await remove(id)).statusCode).toBe(204);
    expect(await list()).toEqual([]);
    const { rows } = await pool.query('SELECT 1 FROM storage_openings WHERE storage_id = $1', [id]);
    expect(rows).toHaveLength(0);
  });

  it('refuses with 409 while a record names the storage, and keeps both', async () => {
    const id = await createdId({ name: 'Bank', kind: 'bank_account' });
    await addRecord(alice.id, id, 'spend', 300);
    const res = await remove(id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toEqual({
      code: 'conflict',
      message: 'Records still use this storage. Delete them first.',
      reason: 'storage_in_use',
    });
    expect(await list()).toEqual([
      {
        id,
        name: 'Bank',
        kind: 'bank_account',
        archived: false,
        balances: [undated('UAH', -300)],
      },
    ]);
  });

  it("answers 404 for another user's storage and keeps it", async () => {
    const id = await createdId({ name: 'Bank', kind: 'bank_account' });
    expect((await remove(id, asBob)).statusCode).toBe(404);
    expect((await list()).map((s) => s.id)).toEqual([id]);
  });

  it('answers 404 for a storage that does not exist', async () => {
    expect((await remove(999999)).statusCode).toBe(404);
  });

  it('answers 401 without a session', async () => {
    const id = await createdId({ name: 'Bank', kind: 'bank_account' });
    expect((await app.inject({ method: 'DELETE', url: `/api/storages/${id}` })).statusCode).toBe(
      401,
    );
  });
});
