import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { signIn, type SignedIn } from '../../test/session.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { authPlugin } from '../auth/routes.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { totalsPlugin } from './routes.ts';

const pool = createTestPool();
let app: FastifyInstance;
let alice: TestUser;
let bob: TestUser;
let asAlice: SignedIn;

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
  await app.register(totalsPlugin, { pool });
  await app.ready();
  asAlice = await signIn(app, alice);
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

async function add(
  userId: number,
  day: string,
  direction: string,
  amountMinor: number,
  currency = 'UAH',
  counted = true,
): Promise<void> {
  await pool.query(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, counted)
     VALUES ($1, $2, $2, $2, $3, $4, $5, $6)`,
    [userId, day, amountMinor, currency, direction, counted],
  );
}

function totals(query: string, as: SignedIn = asAlice) {
  return app.inject({ method: 'GET', url: `/api/totals${query}`, cookies: as.cookies });
}

describe('GET /api/totals', () => {
  it('sums income and spend per month and per currency, and for the year', async () => {
    await add(alice.id, '2026-01-05', 'income', 1000000);
    await add(alice.id, '2026-01-06', 'spend', 25000);
    await add(alice.id, '2026-01-07', 'income', 50000, 'USD');
    await add(alice.id, '2026-03-02', 'spend', 30000);
    await add(alice.id, '2026-03-03', 'spend', -5000);
    await add(alice.id, '2026-03-04', 'transfer', -70000);
    await add(alice.id, '2026-03-05', 'planned', 90000);
    await add(alice.id, '2026-03-06', 'carry_over', 11000);
    await add(alice.id, '2025-12-31', 'income', 777);
    await add(alice.id, '2027-01-01', 'income', 888);
    await add(bob.id, '2026-01-05', 'income', 999);

    const res = await totals('?year=2026');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      year: 2026,
      months: [
        {
          month: '2026-01',
          totals: [
            { currency: 'UAH', incomeMinor: 1000000, spendMinor: 25000 },
            { currency: 'USD', incomeMinor: 50000, spendMinor: 0 },
          ],
        },
        {
          month: '2026-03',
          totals: [{ currency: 'UAH', incomeMinor: 0, spendMinor: 25000 }],
        },
      ],
      totals: [
        { currency: 'UAH', incomeMinor: 1000000, spendMinor: 50000 },
        { currency: 'USD', incomeMinor: 50000, spendMinor: 0 },
      ],
    });
  });

  it('leaves out a record that is not counted, and still lists its month', async () => {
    await add(alice.id, '2026-01-06', 'spend', 25000);
    await add(alice.id, '2026-01-07', 'spend', 4000, 'UAH', false);
    await add(alice.id, '2026-02-07', 'spend', 700, 'UAH', false);
    await add(alice.id, '2026-02-08', 'income', 900, 'UAH', false);

    expect((await totals('?year=2026')).json()).toEqual({
      year: 2026,
      months: [
        { month: '2026-01', totals: [{ currency: 'UAH', incomeMinor: 0, spendMinor: 25000 }] },
        { month: '2026-02', totals: [{ currency: 'UAH', incomeMinor: 0, spendMinor: 0 }] },
      ],
      totals: [{ currency: 'UAH', incomeMinor: 0, spendMinor: 25000 }],
    });
  });

  it('answers an empty year with no months and no totals', async () => {
    expect((await totals('?year=2030')).json()).toEqual({ year: 2030, months: [], totals: [] });
  });

  it.each(['', '?year=26', '?year=0000', '?year=20266', '?year=abc', '?year=2026&x=1'])(
    'refuses %s with 400',
    async (query) => {
      expect((await totals(query)).statusCode).toBe(400);
    },
  );

  it('names year_range for year 0', async () => {
    expect((await totals('?year=0000')).json().error).toMatchObject({
      reason: 'year_range',
      params: { max: 9998 },
    });
  });

  it('answers 401 without a session', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/totals?year=2026' })).statusCode).toBe(
      401,
    );
  });
});
