import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { signIn, type SignedIn } from '../../test/session.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { authPlugin } from '../auth/routes.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { listSavings } from '../savings/repository.ts';
import { listStorages } from '../storages/repository.ts';
import { billsPlugin } from './routes.ts';

interface Bill {
  id: number;
  status: string;
  note: string | null;
  paidOn: string | null;
}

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
  await app.register(billsPlugin, { pool });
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
  category: string | null,
  direction: string,
  day: string | null = '2026-12-01',
  userId = alice.id,
): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `WITH named AS (
       INSERT INTO categories (user_id, name) SELECT $1, $2::text WHERE $2::text IS NOT NULL
       ON CONFLICT (user_id, lower(name)) DO UPDATE SET name = EXCLUDED.name RETURNING id)
     INSERT INTO records (user_id, category_id, occurred_on, period_start, period_end, amount_minor, currency, direction)
     SELECT $1, (SELECT id FROM named), $4::date, '2026-11-16', '2026-12-15', 500, 'UAH', $3
     RETURNING id`,
    [userId, category, direction, day],
  );
  return rows[0]!.id;
}

async function account(userId: number, name = 'ZZ-bank'): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO storages (user_id, name, kind) VALUES ($1, $2, 'bank_account') RETURNING id`,
    [userId, name],
  );
  return rows[0]!.id;
}

async function balance(): Promise<number> {
  return (await listStorages(pool, alice.id))[0]?.balances[0]?.amountMinor ?? 0;
}

async function savingFor(userId: number, name = 'savings:ZZ-car'): Promise<string> {
  await pool.query('INSERT INTO categories (user_id, name) VALUES ($1, $2)', [userId, name]);
  return name;
}

async function savedMinor(): Promise<number | null | undefined> {
  return (await listSavings(pool, alice.id, '2026-11-16'))[0]?.savedMinor;
}

function get(today: string, period = '2026-11-16') {
  return app.inject({
    method: 'GET',
    url: `/api/bills?period=${period}&today=${today}`,
    cookies: asAlice.cookies,
  });
}

async function bills(today = '2026-12-01'): Promise<Bill[]> {
  const res = await get(today);
  expect(res.statusCode).toBe(200);
  return res.json<{ items: Bill[] }>().items;
}

async function statuses(today?: string): Promise<Record<number, string>> {
  return Object.fromEntries((await bills(today)).map((bill) => [bill.id, bill.status]));
}

function pay(id: number, payload: object = { paidOn: '2026-12-02' }) {
  return app.inject({
    method: 'PUT',
    url: `/api/bills/${id}/paid`,
    payload,
    cookies: asAlice.cookies,
    headers: asAlice.headers,
  });
}

function undo(id: number) {
  return app.inject({
    method: 'DELETE',
    url: `/api/bills/${id}/paid?today=2026-12-01`,
    cookies: asAlice.cookies,
    headers: asAlice.headers,
  });
}

describe('GET /api/bills', () => {
  it('tells an overdue bill from one that is still to pay by the day of the browser', async () => {
    const yesterday = await add('mandatory', 'planned', '2026-11-30');
    const today = await add('mandatory', 'planned', '2026-12-01');
    const tomorrow = await add('mandatory', 'planned', '2026-12-02');

    expect(await statuses('2026-12-01')).toEqual({
      [yesterday]: 'overdue',
      [today]: 'to_pay',
      [tomorrow]: 'to_pay',
    });
  });

  it('shows the Ukrainian text of a bill, also when it is paid', async () => {
    const id = await add('mandatory', 'planned');
    await pool.query(`UPDATE records SET label = 'ЗЗ-свет' WHERE id = $1`, [id]);
    await pool.query(
      `INSERT INTO text_translations (user_id, original, uk) VALUES ($1, 'ЗЗ-свет', 'ЗЗ-світло')`,
      [alice.id],
    );

    expect((await bills()).map((bill) => bill.note)).toEqual(['ЗЗ-світло']);
    expect((await pay(id)).json<Bill>().note).toBe('ЗЗ-світло');
  });

  it('calls a bill with no day overdue only after its period', async () => {
    const id = await add('mandatory', 'planned', null);

    expect(await statuses('2026-12-15')).toEqual({ [id]: 'to_pay' });
    expect(await statuses('2026-12-16')).toEqual({ [id]: 'overdue' });
  });

  it('lists the bill categories and every planned record, with what is paid or set aside', async () => {
    const paid = await add('mandatory', 'spend');
    const aside = await add('planned', 'transfer');
    const subscription = await add('subscriptions', 'spend');
    const own = await add('ZZ-car', 'planned');
    await add('daily', 'spend');
    await add(null, 'spend');
    await add('mandatory', 'planned', '2026-12-01', bob.id);

    expect(await statuses()).toEqual({
      [paid]: 'paid',
      [aside]: 'set_aside',
      [subscription]: 'paid',
      [own]: 'to_pay',
    });
  });

  it('answers an empty period with an empty list', async () => {
    expect((await get('2026-12-01', '2020-01-16')).json()).toEqual({ items: [] });
  });

  it('refuses a day that does not exist', async () => {
    expect((await get('2026-02-30')).statusCode).toBe(400);
  });
});

describe('PUT and DELETE /api/bills/:id/paid', () => {
  it('pays a bill from an account, and undo gives everything back', async () => {
    const id = await add('mandatory', 'planned');
    const bank = await account(alice.id);

    const res = await pay(id, { paidOn: '2026-12-02', storageId: bank });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id,
      status: 'paid',
      paidOn: '2026-12-02',
      direction: 'spend',
      storageId: bank,
      occurredOn: '2026-12-01',
    });
    expect(await balance()).toBe(-500);

    expect((await undo(id)).json()).toMatchObject({
      status: 'to_pay',
      paidOn: null,
      direction: 'planned',
      storageId: null,
      occurredOn: '2026-12-01',
    });
    expect(await balance()).toBe(0);
  });

  it('pays a bill from a saving, and undo gives everything back', async () => {
    const saving = await savingFor(alice.id);
    const id = await add('mandatory', 'planned');

    const paid = await pay(id, { paidOn: '2026-12-02', saving: 'SAVINGS:ZZ-car' });

    expect(paid.statusCode).toBe(200);
    expect(paid.json()).toMatchObject({ status: 'paid', saving, storageId: null });
    expect(await savedMinor()).toBe(-500);
    expect((await undo(id)).json()).toMatchObject({ status: 'to_pay', saving: null });
    expect(await savedMinor()).toBe(0);
  });

  it('undoes a payment whose saving was named later, on the page of the record', async () => {
    await savingFor(alice.id);
    const id = await add('mandatory', 'planned');
    await pay(id);
    await pool.query(`UPDATE records SET saving_id = (SELECT id FROM categories WHERE kind = 'savings')
                       WHERE id = ${id}`);

    const res = await undo(id);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'to_pay', saving: null });
  });

  it('pays and undoes a bill whose account was changed on the page of the record', async () => {
    const id = await add('mandatory', 'planned');
    await pool.query(`UPDATE records SET storage_basis = 'cleared' WHERE id = $1`, [id]);

    expect(
      (await pay(id, { paidOn: '2026-12-02', storageId: await account(alice.id) })).json(),
    ).toMatchObject({ status: 'paid' });
    expect(await balance()).toBe(-500);
    await pool.query(`UPDATE records SET storage_basis = 'chosen' WHERE id = $1`, [id]);

    expect((await undo(id)).json()).toMatchObject({ status: 'to_pay' });
    expect(await balance()).toBe(0);
  });

  it('refuses an account and a saving together and a saving of nobody here, and pays nothing', async () => {
    const saving = await savingFor(alice.id);
    await savingFor(bob.id, 'savings:ZZ-bob');
    const id = await add('mandatory', 'planned');

    const both = await pay(id, {
      paidOn: '2026-12-02',
      storageId: await account(alice.id),
      saving,
    });
    expect(both.statusCode).toBe(400);
    expect(both.json().error.reason).toBe('saving_needs_spend');
    const bobs = await pay(id, { paidOn: '2026-12-02', saving: 'savings:ZZ-bob' });
    expect(bobs.statusCode).toBe(400);
    expect(bobs.json().error.reason).toBe('saving_unknown');
    expect(await bills()).toMatchObject([{ id, status: 'to_pay', saving: null }]);
  });

  it('answers a second click like the first', async () => {
    const id = await add('mandatory', 'planned');
    const bank = await account(alice.id);

    await pay(id, { paidOn: '2026-12-02', storageId: bank });
    expect((await pay(id)).json()).toMatchObject({ paidOn: '2026-12-02', storageId: bank });
    await undo(id);
    expect((await undo(id)).json()).toMatchObject({ status: 'to_pay' });
  });

  it('keeps a paid bill of an own category in the list', async () => {
    const id = await add('ZZ-car', 'planned');

    await pay(id);

    expect(await statuses()).toEqual({ [id]: 'paid' });
  });

  it('refuses a record that was never planned, and changes nothing', async () => {
    const id = await add('mandatory', 'spend');

    for (const res of [await pay(id), await undo(id)]) {
      expect(res.statusCode).toBe(409);
      expect(res.json().error.reason).toBe('bill_not_planned');
    }
    expect(await bills()).toMatchObject([{ id, status: 'paid', paidOn: null }]);
  });

  it("answers 404 for another user's bill and refuses another user's account", async () => {
    const bobs = await add('mandatory', 'planned', '2026-12-01', bob.id);
    const own = await add('mandatory', 'planned');
    const bobsBank = await account(bob.id);

    expect((await pay(bobs)).statusCode).toBe(404);
    expect((await undo(bobs)).statusCode).toBe(404);
    expect(
      (await pay(own, { paidOn: '2026-12-02', storageId: bobsBank })).json().error.reason,
    ).toBe('storage_unknown');
  });

  it.each([{}, { paidOn: '2026-02-30' }, { paidOn: '2026-12-02', amountMinor: 5 }])(
    'refuses %j with 400',
    async (payload) => {
      expect((await pay(await add('mandatory', 'planned'), payload)).statusCode).toBe(400);
    },
  );
});
