import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { signIn, type SignedIn } from '../../test/session.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { authPlugin } from '../auth/routes.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { savingsPlugin } from './routes.ts';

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
  await app.register(savingsPlugin, { pool });
  await app.ready();
  asAlice = await signIn(app, alice);
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

const OCTOBER = '2026-10-16';
const NOVEMBER = '2026-11-16';

async function add(
  category: string,
  period: string,
  direction: string,
  amountMinor: number,
  { currency = 'UAH', userId = alice.id } = {},
): Promise<void> {
  await pool.query(
    `WITH named AS (
       INSERT INTO categories (user_id, name) VALUES ($1, $2)
       ON CONFLICT (user_id, lower(name)) DO UPDATE SET name = EXCLUDED.name RETURNING id)
     INSERT INTO records (user_id, category_id, occurred_on, period_start, period_end, amount_minor, currency, direction)
     SELECT $1, id, NULL, $3::date, ($3::date + INTERVAL '1 month')::date - 1, $4, $5, $6 FROM named`,
    [userId, category, period, amountMinor, currency, direction],
  );
}

/** Adds a spend and names the saving that paid it, which must be there already. */
async function paidFrom(
  saving: string,
  category: string,
  amountMinor: number,
  { period = NOVEMBER, currency = 'UAH' } = {},
): Promise<void> {
  await add(category, period, 'spend', amountMinor, { currency });
  await pool.query(
    `UPDATE records SET saving_id = (SELECT id FROM categories WHERE user_id = $1 AND name = $2)
      WHERE id = (SELECT max(id) FROM records)`,
    [alice.id, saving],
  );
}

function send(method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, payload?: object) {
  return app.inject({
    method,
    url,
    cookies: asAlice.cookies,
    headers: asAlice.headers,
    ...(payload === undefined ? {} : { payload }),
  });
}

async function savings(period = NOVEMBER): Promise<unknown[]> {
  return (await send('GET', `/api/savings?period=${period}`)).json().items;
}

const goal = (over: object = {}) => ({
  category: 'savings:ZZ-car',
  currency: 'UAH',
  targetMinor: 290_000,
  dueOn: null,
  ...over,
});

describe('GET /api/savings', () => {
  it('adds the moves of a period to the money carried into it, and counts no older move twice', async () => {
    await add('savings:ZZ-car', OCTOBER, 'carry_over', 100_000);
    await add('savings:ZZ-car', OCTOBER, 'transfer', 30_000);
    await add('savings:ZZ-car', NOVEMBER, 'carry_over', 130_000);
    await add('savings:ZZ-car', NOVEMBER, 'transfer', 20_000);
    await add('savings:ZZ-car', NOVEMBER, 'transfer', -5_000);

    expect(await savings()).toEqual([
      {
        category: 'savings:ZZ-car',
        kind: 'savings',
        currency: 'UAH',
        savedMinor: 145_000,
        depositsMinor: 20_000,
        withdrawalsMinor: 5_000,
        goal: null,
      },
    ]);
    expect(await savings(OCTOBER)).toMatchObject([
      { savedMinor: 130_000, depositsMinor: 30_000, withdrawalsMinor: 0 },
    ]);
  });

  it('sums every move of a saving that never had money carried over', async () => {
    await add('savings:ZZ-car', OCTOBER, 'transfer', 30_000);
    await add('savings:ZZ-car', NOVEMBER, 'transfer', 20_000);

    expect(await savings()).toMatchObject([{ savedMinor: 50_000, depositsMinor: 20_000 }]);
  });

  it('counts a move kept out of the totals, because the money is in the saving all the same', async () => {
    await add('savings:ZZ-car', NOVEMBER, 'transfer', 20_000);
    await pool.query('UPDATE records SET counted = FALSE WHERE user_id = $1', [alice.id]);

    expect(await savings()).toMatchObject([{ savedMinor: 20_000, depositsMinor: 20_000 }]);
  });

  it('leaves out the leg of a move between accounts, as the sums of the records do', async () => {
    await add('savings:ZZ-car', NOVEMBER, 'transfer', 20_000);
    await pool.query(
      `WITH move AS (INSERT INTO moves (user_id) VALUES ($1) RETURNING id),
            account AS (INSERT INTO storages (user_id, name, kind) VALUES ($1, 'ZZ-Bank', 'bank_account') RETURNING id)
       INSERT INTO records (user_id, category_id, occurred_on, period_start, period_end, amount_minor, currency, direction, storage_id, move_id)
       SELECT $1, c.id, $2::date, $2::date, $2::date, 700, 'UAH', 'transfer', account.id, move.id
         FROM move, account, categories AS c WHERE c.user_id = $1`,
      [alice.id, NOVEMBER],
    );

    expect(await savings()).toMatchObject([{ savedMinor: 20_000, depositsMinor: 20_000 }]);
  });

  it('keeps two currencies apart', async () => {
    await add('savings:ZZ-car', NOVEMBER, 'transfer', 20_000);
    await add('savings:ZZ-car', NOVEMBER, 'transfer', 700, { currency: 'USD' });

    expect(await savings()).toMatchObject([
      { currency: 'UAH', savedMinor: 20_000 },
      { currency: 'USD', savedMinor: 700 },
    ]);
  });

  it('answers what a pot spent and got back, after the savings', async () => {
    await add('pot:ZZ-cafe', NOVEMBER, 'spend', 4_000);
    await add('pot:ZZ-cafe', NOVEMBER, 'spend', -500);
    await add('pot:ZZ-cafe', NOVEMBER, 'planned', 9_000);
    await add('savings:ZZ-car', NOVEMBER, 'transfer', 20_000);

    expect(await savings()).toMatchObject([
      { category: 'savings:ZZ-car' },
      {
        category: 'pot:ZZ-cafe',
        kind: 'pot',
        savedMinor: null,
        depositsMinor: 500,
        withdrawalsMinor: 4_000,
      },
    ]);
  });

  it('takes a spend off the saving that paid it, once, and off its own list', async () => {
    await add('savings:ZZ-car', NOVEMBER, 'transfer', 10_000);
    await add('savings:ZZ-car', NOVEMBER, 'transfer', 500, { currency: 'USD' });
    await paidFrom('savings:ZZ-car', 'pot:ZZ-cafe', 3_000);
    await paidFrom('savings:ZZ-car', 'ZZ-food', 200, { currency: 'USD' });

    expect(await savings()).toMatchObject([
      { category: 'savings:ZZ-car', currency: 'UAH', savedMinor: 7_000, withdrawalsMinor: 3_000 },
      { category: 'savings:ZZ-car', currency: 'USD', savedMinor: 300, withdrawalsMinor: 200 },
      { category: 'pot:ZZ-cafe', withdrawalsMinor: 3_000 },
    ]);
  });

  it('takes a spend off once when its category is the saving that paid it', async () => {
    await add('savings:ZZ-car', NOVEMBER, 'transfer', 10_000);
    await paidFrom('savings:ZZ-car', 'savings:ZZ-car', 3_000);

    expect(await savings()).toMatchObject([{ savedMinor: 7_000, withdrawalsMinor: 3_000 }]);
  });

  it('gives a refund back to the saving, and counts no spend from before a carry-over', async () => {
    await add('savings:ZZ-car', OCTOBER, 'transfer', 10_000);
    await paidFrom('savings:ZZ-car', 'ZZ-food', 4_000, { period: OCTOBER });
    await add('savings:ZZ-car', NOVEMBER, 'carry_over', 6_000);
    await paidFrom('savings:ZZ-car', 'ZZ-food', -1_000);

    expect(await savings()).toMatchObject([{ savedMinor: 7_000, depositsMinor: 1_000 }]);
    expect(await savings(OCTOBER)).toMatchObject([{ savedMinor: 6_000, withdrawalsMinor: 4_000 }]);
  });

  it('leaves out other categories and other people', async () => {
    await add('ZZ-food', NOVEMBER, 'spend', 4_000);
    await add('savings:ZZ-boat', NOVEMBER, 'transfer', 4_000, { userId: bob.id });

    expect(await savings()).toEqual([]);
  });

  it('refuses a day that does not exist', async () => {
    const res = await send('GET', '/api/savings?period=2026-02-30');

    expect(res.statusCode).toBe(400);
    expect(res.json().error.reason).toBe('not_a_day');
  });
});

describe('PUT and DELETE /api/savings/goals', () => {
  it('sets, changes and removes a goal', async () => {
    await add('savings:ZZ-car', NOVEMBER, 'transfer', 20_000);

    const set = await send('PUT', '/api/savings/goals', goal({ dueOn: '2027-06-01' }));
    expect(set.statusCode).toBe(200);
    expect(set.json()).toEqual({ targetMinor: 290_000, dueOn: '2027-06-01' });
    expect(await savings()).toMatchObject([
      { goal: { targetMinor: 290_000, dueOn: '2027-06-01' } },
    ]);

    await send('PUT', '/api/savings/goals', goal({ category: 'SAVINGS:zz-car', targetMinor: 1 }));
    expect(await savings()).toMatchObject([{ goal: { targetMinor: 1, dueOn: null } }]);

    const query = 'category=savings:ZZ-car&currency=UAH';
    expect((await send('DELETE', `/api/savings/goals?${query}`)).statusCode).toBe(204);
    expect(await savings()).toMatchObject([{ goal: null }]);
    expect((await send('DELETE', `/api/savings/goals?${query}`)).statusCode).toBe(204);
  });

  it('shows a goal in a currency nothing was saved in yet', async () => {
    await add('savings:ZZ-car', NOVEMBER, 'transfer', 20_000);

    await send('PUT', '/api/savings/goals', goal({ currency: 'USD', targetMinor: 900 }));

    expect(await savings()).toMatchObject([
      { currency: 'UAH', goal: null },
      { currency: 'USD', savedMinor: 0, goal: { targetMinor: 900 } },
    ]);
  });

  it('answers 404 for a category of someone else', async () => {
    await add('savings:ZZ-car', NOVEMBER, 'transfer', 4_000, { userId: bob.id });

    const res = await send('PUT', '/api/savings/goals', goal());

    expect(res.statusCode).toBe(404);
    expect(res.json().error.reason).toBe('category_missing');
    expect((await pool.query('SELECT 1 FROM savings_goals')).rows).toEqual([]);
  });

  it('refuses a goal on a category that holds no savings', async () => {
    await add('ZZ-food', NOVEMBER, 'spend', 4_000);

    const res = await send('PUT', '/api/savings/goals', goal({ category: 'ZZ-food' }));

    expect(res.statusCode).toBe(400);
    expect(res.json().error.reason).toBe('category_not_savings');
  });

  it.each([
    ['a target of nothing', { targetMinor: 0 }],
    ['a day that does not exist', { dueOn: '2027-02-30' }],
    ['a currency that does not exist', { currency: 'ZZZ' }],
  ])('refuses %s', async (_what, over) => {
    await add('savings:ZZ-car', NOVEMBER, 'transfer', 4_000);

    expect((await send('PUT', '/api/savings/goals', goal(over))).statusCode).toBe(400);
  });
});

describe('POST /api/savings', () => {
  it('lists a new saving with nothing in it, and answers the same one for another spelling', async () => {
    const first = await send('POST', '/api/savings', { name: ' ZZ-Car ' });
    const again = await send('POST', '/api/savings', { name: 'zz-car' });

    expect(first.statusCode).toBe(201);
    expect(first.json()).toEqual({ category: 'savings:ZZ-Car', created: true });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ category: 'savings:ZZ-Car', created: false });
    expect(await savings()).toEqual([
      {
        category: 'savings:ZZ-Car',
        kind: 'savings',
        currency: null,
        savedMinor: 0,
        depositsMinor: 0,
        withdrawalsMinor: 0,
        goal: null,
      },
    ]);
  });

  it('stores the Ukrainian name of a new saving as it was typed, with no kind in it', async () => {
    const res = await send('POST', '/api/savings', { name: 'ZZ-Car', nameUk: ' ЗЗ-Авто ' });

    expect(res.statusCode).toBe(201);
    const { rows } = await pool.query('SELECT name, name_uk FROM categories');
    expect(rows).toEqual([{ name: 'savings:ZZ-Car', name_uk: 'ЗЗ-Авто' }]);
  });

  it('refuses a Ukrainian name above 60 characters and makes no saving', async () => {
    const res = await send('POST', '/api/savings', { name: 'ZZ-Car', nameUk: 'ї'.repeat(61) });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({ reason: 'name_too_long', params: { max: 60 } });
    expect((await pool.query('SELECT 1 FROM categories')).rowCount).toBe(0);
  });

  it.each([
    ['  ', 'name_blank'],
    ['x'.repeat(53), 'name_too_long'],
  ])('refuses the name %j', async (name, reason) => {
    const res = await send('POST', '/api/savings', { name });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.reason).toBe(reason);
  });

  it('takes a name only as long as a record can carry it as a category', async () => {
    const longest = await send('POST', '/api/savings', { name: 'x'.repeat(52) });
    const refused = await send('POST', '/api/savings', { name: 'x'.repeat(53) });

    expect(longest.statusCode).toBe(201);
    expect(longest.json().category).toHaveLength(60);
    expect(refused.json().error.params).toEqual({ max: 52 });
  });
});
