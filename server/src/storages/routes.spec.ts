import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
  balances: { currency: string; amountMinor: number }[];
}

const pool = createTestPool();
let app: FastifyInstance;
let alice: TestUser;
let bob: TestUser;
let asAlice: SignedIn;
let asBob: SignedIn;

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

async function list(as: SignedIn = asAlice): Promise<StorageBody[]> {
  const res = await app.inject({ method: 'GET', url: '/api/storages', cookies: as.cookies });
  expect(res.statusCode).toBe(200);
  return res.json<{ items: StorageBody[] }>().items;
}

async function addRecord(
  userId: number,
  storageId: number,
  direction: string,
  amountMinor: number,
  currency = 'UAH',
): Promise<void> {
  await pool.query(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, storage_id)
     VALUES ($1, '2026-03-01', '2026-03-01', '2026-03-01', $2, $3, $4, $5)`,
    [userId, amountMinor, currency, direction, storageId],
  );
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
      balances: [
        { currency: 'UAH', amountMinor: 120000 },
        { currency: 'USD', amountMinor: 50000 },
      ],
    });
  });

  it('lists a storage made with no openings with no balances', async () => {
    expect((await create({ name: 'Wallet', kind: 'wallet' })).statusCode).toBe(201);
    expect(await list()).toEqual([
      { id: expect.any(Number), name: 'Wallet', kind: 'wallet', balances: [] },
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
    await addRecord(alice.id, bank, 'transfer', -30000);
    await addRecord(alice.id, bank, 'transfer', 2400, 'USD');
    expect(await list()).toEqual([
      {
        id: bank,
        name: 'Bank',
        kind: 'bank_account',
        balances: [
          { currency: 'UAH', amountMinor: 101000 },
          { currency: 'USD', amountMinor: 2400 },
        ],
      },
    ]);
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
