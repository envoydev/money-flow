import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { signIn, type SignedIn } from '../../test/session.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { authPlugin } from '../auth/routes.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { movesPlugin } from './routes.ts';

const pool = createTestPool();
let app: FastifyInstance;
let alice: TestUser;
let bob: TestUser;
let asAlice: SignedIn;
let bank: number;
let vault: number;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  alice = await createTestUser(pool, 'alice');
  bob = await createTestUser(pool, 'bob');
  bank = await storageOf(alice.id, 'Bank');
  vault = await storageOf(alice.id, 'Vault');
  app = createBaseApp();
  await app.register(authPlugin, { pool });
  await app.register(movesPlugin, { pool });
  await app.ready();
  asAlice = await signIn(app, alice);
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

async function storageOf(userId: number, name: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    "INSERT INTO storages (user_id, name, kind) VALUES ($1, $2, 'other') RETURNING id",
    [userId, name],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('storage insert returned no id');
  return id;
}

function send(payload: object) {
  return app.inject({
    method: 'POST',
    url: '/api/moves',
    payload,
    cookies: asAlice.cookies,
    headers: asAlice.headers,
  });
}

async function counts(): Promise<{ moves: number; records: number }> {
  const { rows } = await pool.query<{ moves: number; records: number }>(
    'SELECT (SELECT count(*) FROM moves)::bigint AS moves, (SELECT count(*) FROM records)::bigint AS records',
  );
  return rows[0] ?? { moves: -1, records: -1 };
}

const exchange = () => ({
  occurredOn: '2026-03-14',
  from: { storageId: bank, amountMinor: 1000000, currency: 'UAH' },
  to: { storageId: vault, amountMinor: 24000, currency: 'USD' },
});

describe('POST /api/moves', () => {
  it('writes both legs of an exchange under one move', async () => {
    const res = await send(exchange());
    expect(res.statusCode).toBe(201);
    const body = res.json<{ id: number; records: object[] }>();
    const leg = {
      id: expect.any(Number),
      occurredOn: '2026-03-14',
      periodStart: '2026-02-16',
      periodEnd: '2026-03-15',
      direction: 'transfer',
      note: null,
      storageGuessed: false,
      moveId: body.id,
      unsettledCellId: null,
      fromSheet: false,
      category: null,
      categoryKind: null,
      labels: [],
      saving: null,
      counted: false,
      cameBack: false,
      createdAt: expect.any(String),
    };
    expect(body).toEqual({
      id: expect.any(Number),
      records: [
        { ...leg, amountMinor: -1000000, currency: 'UAH', storageId: bank },
        { ...leg, amountMinor: 24000, currency: 'USD', storageId: vault },
      ],
    });
    expect(await counts()).toEqual({ moves: 1, records: 2 });
  });

  it('gives both legs the imported sheet period that holds the day', async () => {
    const file = await pool.query<{ id: number }>(
      `INSERT INTO source_files (path, sha256, layout_group) VALUES ('ZZ-2026/ZZ-sheet.xlsx', 'ZZ-hash', 'L05')
       ON CONFLICT (path) DO UPDATE SET path = EXCLUDED.path RETURNING id`,
    );
    const cell = await pool.query<{ id: number }>(
      `INSERT INTO source_cells (source_file_id, sheet, cell_range, extract_id, kind)
       VALUES ($1, 'ZZ-sheet', 'B2', 'ZZ-extract', 'record') RETURNING id`,
      [file.rows[0]!.id],
    );
    await pool.query(
      `INSERT INTO records (user_id, source_cell_id, occurred_on, period_start, period_end, amount_minor, currency, direction)
       VALUES ($1, $2, '2026-11-20', '2026-11-16', '2026-12-15', 100, 'UAH', 'spend')`,
      [alice.id, cell.rows[0]!.id],
    );

    const res = await send({ ...exchange(), occurredOn: '2026-12-07' });

    const legs = res.json<{ records: { periodStart: string; periodEnd: string }[] }>().records;
    expect(legs.map((leg) => [leg.periodStart, leg.periodEnd])).toEqual([
      ['2026-11-16', '2026-12-15'],
      ['2026-11-16', '2026-12-15'],
    ]);
  });

  it('moves another currency inside one storage', async () => {
    const res = await send({
      occurredOn: '2026-03-14',
      from: { storageId: bank, amountMinor: 1000000, currency: 'UAH' },
      to: { storageId: bank, amountMinor: 24000, currency: 'USD' },
    });
    expect(res.statusCode).toBe(201);
  });

  it('refuses the same storage with the same currency on both sides', async () => {
    const res = await send({
      occurredOn: '2026-03-14',
      from: { storageId: bank, amountMinor: 100, currency: 'UAH' },
      to: { storageId: bank, amountMinor: 100, currency: 'UAH' },
    });
    expect(res.statusCode).toBe(400);
    expect(await counts()).toEqual({ moves: 0, records: 0 });
  });

  it("answers another user's storage as unknown and writes nothing", async () => {
    const bobsBank = await storageOf(bob.id, 'Bank');
    const res = await send({ ...exchange(), to: { ...exchange().to, storageId: bobsBank } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('Unknown storage.');
    expect(await counts()).toEqual({ moves: 0, records: 0 });
  });

  it('writes nothing when the second leg names an unknown currency', async () => {
    const res = await send({ ...exchange(), to: { ...exchange().to, currency: 'GBP' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('Unknown currency.');
    expect(await counts()).toEqual({ moves: 0, records: 0 });
  });

  it.each([
    ['a zero amount', { from: { storageId: 1, amountMinor: 0, currency: 'UAH' } }],
    ['a negative amount', { from: { storageId: 1, amountMinor: -5, currency: 'UAH' } }],
    [
      'an amount past 15 digits',
      { from: { storageId: 1, amountMinor: 1_000_000_000_000_000, currency: 'UAH' } },
    ],
    ['a day that does not exist', { occurredOn: '2026-02-30' }],
    ['an extra property', { label: 'x' }],
  ])('refuses %s with 400', async (_name, change) => {
    const res = await send({ ...exchange(), ...change });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
  });

  it.each([
    ['a day that does not exist', { occurredOn: '2026-02-30' }, 'not_a_day'],
    ['an extra property', { label: 'x' }, 'request_invalid'],
  ])('names the reason for %s', async (_name, change, reason) => {
    const res = await send({ ...exchange(), ...change });
    expect(res.json().error.reason).toBe(reason);
  });

  it('answers 401 without a session', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/moves', payload: exchange() });
    expect(res.statusCode).toBe(401);
  });
});
