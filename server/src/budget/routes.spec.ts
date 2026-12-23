import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { signIn, type SignedIn } from '../../test/session.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { authPlugin } from '../auth/routes.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { changeStartDay } from '../periods/repository.ts';
import { budgetPlugin } from './routes.ts';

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
  await pool.query('TRUNCATE source_files RESTART IDENTITY CASCADE');
  alice = await createTestUser(pool, 'alice');
  bob = await createTestUser(pool, 'bob');
  app = createBaseApp();
  await app.register(authPlugin, { pool });
  await app.register(budgetPlugin, { pool });
  await app.ready();
  asAlice = await signIn(app, alice);
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

const DECEMBER = { start: '2026-12-16', end: '2027-01-15' };

interface Spend {
  readonly amount: number;
  readonly category?: string;
  readonly direction?: string;
  readonly currency?: string;
  readonly period?: { start: string; end: string };
  readonly imported?: boolean;
  readonly counted?: boolean;
}

async function categoryId(userId: number, name: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO categories (user_id, name) VALUES ($1, $2)
     ON CONFLICT (user_id, lower(name)) DO UPDATE SET name = categories.name RETURNING id`,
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

async function spend(userId: number, row: Spend): Promise<void> {
  const period = row.period ?? DECEMBER;
  await pool.query(
    `INSERT INTO records (user_id, source_cell_id, occurred_on, period_start, period_end, amount_minor, currency, direction, category_id, counted)
     VALUES ($1, $2, $3, $3, $4, $5, $6, $7, $8, $9)`,
    [
      userId,
      row.imported ? await sourceCell() : null,
      period.start,
      period.end,
      row.amount,
      row.currency ?? 'UAH',
      row.direction ?? 'spend',
      row.category === undefined ? null : await categoryId(userId, row.category),
      row.counted ?? true,
    ],
  );
}

function budget(query: string, as: SignedIn = asAlice) {
  return app.inject({ method: 'GET', url: `/api/budget${query}`, cookies: as.cookies });
}

function setPlan(payload: object, as: SignedIn = asAlice) {
  return app.inject({
    method: 'PUT',
    url: '/api/budget/plans',
    payload,
    cookies: as.cookies,
    headers: as.headers,
  });
}

const CAR_PLAN = { month: '2026-12', category: 'ZZ-Car', currency: 'UAH', amountMinor: 50000 };

describe('GET /api/budget', () => {
  it('answers a month with no plan and no spend with its period and no lines', async () => {
    const res = await budget('?month=2026-12');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ month: '2026-12', period: DECEMBER, lines: [] });
  });

  it('sums the spends of a planned category, refunds netted out', async () => {
    await setPlan(CAR_PLAN);
    await spend(alice.id, { amount: 12000, category: 'ZZ-Car' });
    await spend(alice.id, { amount: 3000, category: 'ZZ-Car' });
    await spend(alice.id, { amount: -2000, category: 'ZZ-Car' });

    expect((await budget('?month=2026-12')).json().lines).toEqual([
      {
        category: 'ZZ-Car',
        categoryKind: 'custom',
        currency: 'UAH',
        plannedMinor: 50000,
        spentMinor: 13000,
      },
    ]);
  });

  it('leaves a spend that is not counted out of the spent amount', async () => {
    await setPlan(CAR_PLAN);
    await spend(alice.id, { amount: 12000, category: 'ZZ-Car' });
    await spend(alice.id, { amount: 3000, category: 'ZZ-Car', counted: false });

    expect((await budget('?month=2026-12')).json().lines).toEqual([
      {
        category: 'ZZ-Car',
        categoryKind: 'custom',
        currency: 'UAH',
        plannedMinor: 50000,
        spentMinor: 12000,
      },
    ]);
  });

  it('lists an unplanned category, a spend with no category, and leaves out income', async () => {
    await spend(alice.id, { amount: 700, category: 'ZZ-Food' });
    await spend(alice.id, { amount: 90 });
    await spend(alice.id, { amount: 100000, category: 'ZZ-Food', direction: 'income' });

    expect((await budget('?month=2026-12')).json().lines).toEqual([
      {
        category: 'ZZ-Food',
        categoryKind: 'custom',
        currency: 'UAH',
        plannedMinor: null,
        spentMinor: 700,
      },
      { category: null, categoryKind: null, currency: 'UAH', plannedMinor: null, spentMinor: 90 },
    ]);
  });

  it('keeps each currency of a category on its own line', async () => {
    await setPlan(CAR_PLAN);
    await spend(alice.id, { amount: 500, category: 'ZZ-Car', currency: 'USD' });

    expect((await budget('?month=2026-12')).json().lines).toEqual([
      {
        category: 'ZZ-Car',
        categoryKind: 'custom',
        currency: 'UAH',
        plannedMinor: 50000,
        spentMinor: 0,
      },
      {
        category: 'ZZ-Car',
        categoryKind: 'custom',
        currency: 'USD',
        plannedMinor: null,
        spentMinor: 500,
      },
    ]);
  });

  it("never shows another user's plan or spend", async () => {
    const asBob = await signIn(app, bob);
    await setPlan(CAR_PLAN, asBob);
    await spend(bob.id, { amount: 100, category: 'ZZ-Car' });

    expect((await budget('?month=2026-12')).json().lines).toEqual([]);
  });

  it('answers the month of the period a day falls in', async () => {
    await setPlan(CAR_PLAN);

    const res = await budget('?day=2027-01-10');

    expect(res.json()).toMatchObject({ month: '2026-12', period: DECEMBER });
    expect(res.json().lines).toHaveLength(1);
  });

  it('uses the imported period that starts in the month', async () => {
    const sheet = { start: '2026-11-10', end: '2026-12-09' };
    await spend(alice.id, { amount: 400, category: 'ZZ-Car', period: sheet, imported: true });

    expect((await budget('?month=2026-11')).json()).toEqual({
      month: '2026-11',
      period: sheet,
      lines: [
        {
          category: 'ZZ-Car',
          categoryKind: 'custom',
          currency: 'UAH',
          plannedMinor: null,
          spentMinor: 400,
        },
      ],
    });
  });

  it('starts the month after a sheet period that ends inside it, as the records do', async () => {
    const sheet = { start: '2026-10-10', end: '2026-11-19' };
    const next = { start: '2026-11-20', end: '2026-12-15' };
    await spend(alice.id, { amount: 1, period: sheet, imported: true });
    await spend(alice.id, { amount: 700, category: 'ZZ-Car', period: next });

    expect((await budget('?day=2026-11-25')).json().period).toEqual(next);
    expect((await budget('?month=2026-11')).json()).toMatchObject({
      period: next,
      lines: [{ category: 'ZZ-Car', spentMinor: 700 }],
    });
  });

  it('keeps a plan under its month when the start day changes', async () => {
    await setPlan(CAR_PLAN);

    await changeStartDay(pool, alice.id, 1);

    expect((await budget('?month=2026-12')).json()).toMatchObject({
      period: { start: '2026-12-01', end: '2026-12-31' },
      lines: [{ category: 'ZZ-Car', plannedMinor: 50000 }],
    });
  });

  it.each(['', '?month=2026-12&day=2026-12-20', '?month=2026-13', '?day=2026-02-30', '?x=1'])(
    'refuses %s with 400',
    async (query) => {
      const res = await budget(query);

      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
    },
  );

  it('answers 401 without a session', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/budget?month=2026-12' })).statusCode).toBe(
      401,
    );
  });
});

describe('PUT /api/budget/plans', () => {
  it('creates, updates and removes a plan', async () => {
    const created = await setPlan(CAR_PLAN);
    const updated = await setPlan({ ...CAR_PLAN, amountMinor: 60000 });
    const removed = await setPlan({ ...CAR_PLAN, amountMinor: 0 });

    expect(created.statusCode).toBe(200);
    expect(created.json()).toEqual({
      category: 'ZZ-Car',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: 50000,
      spentMinor: 0,
    });
    expect(updated.json().plannedMinor).toBe(60000);
    expect(removed.json().plannedMinor).toBeNull();
    const plans = await pool.query('SELECT 1 FROM category_plans');
    expect(plans.rowCount).toBe(0);
  });

  it('sends the kind of the category, stored or not', async () => {
    const list = { ...CAR_PLAN, category: 'pot:ZZ-cafe' };

    const set = await setPlan(list);
    const removed = await setPlan({ ...list, amountMinor: 0 });
    const missing = await setPlan({ ...list, category: 'savings:ZZ-new', amountMinor: 0 });

    expect(set.json()).toMatchObject({ category: 'pot:ZZ-cafe', categoryKind: 'pot' });
    expect(removed.json()).toMatchObject({ category: 'pot:ZZ-cafe', categoryKind: 'pot' });
    expect(missing.json()).toMatchObject({ category: 'savings:ZZ-new', categoryKind: 'savings' });
  });

  it('makes no category when it removes a plan that is not there', async () => {
    const res = await setPlan({ ...CAR_PLAN, category: 'ZZ-Typo', amountMinor: 0 });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      category: 'ZZ-Typo',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: null,
      spentMinor: 0,
    });
    const categories = await pool.query("SELECT 1 FROM categories WHERE name = 'ZZ-Typo'");
    expect(categories.rowCount).toBe(0);
  });

  it('updates the same plan for another spelling of the category', async () => {
    await setPlan(CAR_PLAN);

    const res = await setPlan({ ...CAR_PLAN, category: 'zz-car', amountMinor: 70000 });

    expect(res.json()).toMatchObject({ category: 'ZZ-Car', plannedMinor: 70000 });
    const plans = await pool.query('SELECT 1 FROM category_plans');
    expect(plans.rowCount).toBe(1);
  });

  it('answers the spent amount with the plan', async () => {
    await spend(alice.id, { amount: 4500, category: 'ZZ-Car' });

    expect((await setPlan(CAR_PLAN)).json().spentMinor).toBe(4500);
  });

  it.each([
    ['an unknown currency', { currency: 'XYZ' }, 'currency_unknown'],
    ['a blank category', { category: '  ' }, 'name_blank'],
    ['the reserved category', { category: '-' }, 'category_reserved'],
    ['a month 13', { month: '2026-13' }, 'request_invalid'],
    ['a negative amount', { amountMinor: -1 }, 'request_invalid'],
    ['a fractional amount', { amountMinor: 1.5 }, 'request_invalid'],
    ['an extra property', { other: 1 }, 'request_invalid'],
  ])('refuses %s with 400', async (_case, change, reason) => {
    const res = await setPlan({ ...CAR_PLAN, ...change });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.reason).toBe(reason);
  });

  it('answers 403 without the XSRF header', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/budget/plans',
      payload: CAR_PLAN,
      cookies: asAlice.cookies,
    });

    expect(res.statusCode).toBe(403);
  });
});

describe('POST /api/budget/plans/copy', () => {
  const copy = (month: string, as: SignedIn = asAlice) =>
    app.inject({
      method: 'POST',
      url: '/api/budget/plans/copy',
      payload: { month },
      cookies: as.cookies,
      headers: as.headers,
    });

  it('copies the plans of the latest earlier month and keeps the ones the month has', async () => {
    const plan = { currency: 'UAH', amountMinor: 100 };
    await setPlan({ ...plan, month: '2026-09', category: 'ZZ-old' });
    await setPlan({ ...plan, month: '2026-10', category: 'ZZ-a' });
    await setPlan({ ...plan, month: '2026-10', category: 'ZZ-b' });
    await setPlan({ ...plan, month: '2026-10', category: 'ZZ-c' });
    await setPlan({ ...plan, month: '2026-12', category: 'ZZ-a', amountMinor: 7 });
    await setPlan({ ...plan, month: '2026-11', category: 'ZZ-bob' }, await signIn(app, bob));

    const res = await copy('2026-12');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ copied: 2, from: '2026-10' });
    expect(res.json().budget.month).toBe('2026-12');
    expect(
      res
        .json<{ budget: { lines: { category: string; plannedMinor: number }[] } }>()
        .budget.lines.map((line) => [line.category, line.plannedMinor]),
    ).toEqual([
      ['ZZ-a', 7],
      ['ZZ-b', 100],
      ['ZZ-c', 100],
    ]);
    expect((await copy('2026-12')).json().copied).toBe(0);
  });

  it('answers 0 when no earlier month has a plan', async () => {
    expect((await copy('2026-12')).json()).toMatchObject({ copied: 0, from: null });
  });

  it.each(['2026-13', '0000-01'])('refuses %s, a month that is none', async (month) => {
    expect((await copy(month)).statusCode).toBe(400);
  });
});
