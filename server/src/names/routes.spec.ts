import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { signIn, type SignedIn } from '../../test/session.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { authPlugin } from '../auth/routes.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { namesPlugin } from './routes.ts';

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
  await app.register(namesPlugin, { pool });
  await app.ready();
  asAlice = await signIn(app, alice);
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

type Kind = 'categories' | 'labels';

function add(kind: Kind, payload: unknown, as: SignedIn = asAlice) {
  return app.inject({
    method: 'POST',
    url: `/api/${kind}`,
    payload: payload as object,
    cookies: as.cookies,
    headers: as.headers,
  });
}

describe.each(['categories', 'labels'] as const)('POST /api/%s', (kind) => {
  it('creates a name, then answers the stored spelling for another spelling', async () => {
    const first = await add(kind, { name: ' ZZ-Car ' });
    const again = await add(kind, { name: 'zz-car' });

    expect(first.statusCode).toBe(201);
    expect(first.json()).toEqual({ name: 'ZZ-Car', created: true });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ name: 'ZZ-Car', created: false });
  });

  it.each([
    ['an empty name', { name: '' }, 'name_blank'],
    ['a blank name', { name: '  ' }, 'name_blank'],
    ['61 characters', { name: 'x'.repeat(61) }, 'name_too_long'],
    ['no name', {}, 'request_invalid'],
    ['an extra property', { name: 'ZZ-x', other: 1 }, 'request_invalid'],
    ['a number', { name: 5 }, 'request_invalid'],
  ])('refuses %s with 400', async (_case, payload, reason) => {
    const res = await add(kind, payload);

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({ code: 'validation_failed', reason });
  });

  it('creates a name another user already has', async () => {
    await add(kind, { name: 'ZZ-Car' }, await signIn(app, bob));

    expect((await add(kind, { name: 'ZZ-Car' })).statusCode).toBe(201);
  });

  it('answers 401 without a session', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/${kind}`,
      payload: { name: 'ZZ-x' },
    });

    expect(res.statusCode).toBe(401);
  });

  it('answers 403 without the XSRF header', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/${kind}`,
      payload: { name: 'ZZ-x' },
      cookies: asAlice.cookies,
    });

    expect(res.statusCode).toBe(403);
  });
});

describe('the category and label rules', () => {
  it("refuses '-' as a category", async () => {
    expect((await add('categories', { name: '-' })).json().error.reason).toBe('category_reserved');
  });

  it('stores a sheet category name in the sheet spelling', async () => {
    expect((await add('categories', { name: 'Daily' })).json()).toEqual({
      name: 'daily',
      created: true,
    });
  });

  it.each(['Pot', 'savings', 'NOT_COUNTED'])('refuses the flag %s as a label', async (name) => {
    const res = await add('labels', { name });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.reason).toBe('label_reserved');
  });

  it('accepts a label named like a sheet category', async () => {
    expect((await add('labels', { name: 'Daily' })).statusCode).toBe(201);
  });

  it('keeps a category and a label of the same name apart', async () => {
    await add('labels', { name: 'zz-tag' });

    expect((await add('categories', { name: 'ZZ-tag' })).statusCode).toBe(201);
  });
});

function change(kind: Kind, payload: unknown) {
  return app.inject({
    method: 'PATCH',
    url: `/api/${kind}`,
    payload: payload as object,
    cookies: asAlice.cookies,
    headers: asAlice.headers,
  });
}

/** Every stored name with its Ukrainian one, for all users. */
async function ukrainian(kind: Kind): Promise<unknown[]> {
  const table = kind === 'categories' ? 'categories' : 'tags';
  const { rows } = await pool.query(`SELECT name, name_uk FROM ${table} ORDER BY id`);
  return rows;
}

describe.each(['categories', 'labels'] as const)('the Ukrainian name in /api/%s', (kind) => {
  it('is stored with a new name, without the spaces around it', async () => {
    const res = await add(kind, { name: 'ZZ-Car', nameUk: ' ЗЗ-Авто ' });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ name: 'ZZ-Car', created: true });
    expect(await ukrainian(kind)).toEqual([{ name: 'ZZ-Car', name_uk: 'ЗЗ-Авто' }]);
  });

  it.each(['', '  ', null])('is none for %j', async (nameUk) => {
    expect((await add(kind, { name: 'ZZ-Car', nameUk })).statusCode).toBe(201);
    expect(await ukrainian(kind)).toEqual([{ name: 'ZZ-Car', name_uk: null }]);
  });

  it('stays as it was when the name exists already', async () => {
    await add(kind, { name: 'ZZ-Car', nameUk: 'ЗЗ-Авто' });

    const again = await add(kind, { name: 'zz-car', nameUk: 'ЗЗ-Інше' });

    expect(again.json()).toEqual({ name: 'ZZ-Car', created: false });
    expect(await ukrainian(kind)).toEqual([{ name: 'ZZ-Car', name_uk: 'ЗЗ-Авто' }]);
  });

  it('is changed for a name in any spelling, then cleared', async () => {
    await add(kind, { name: 'ZZ-Car' });

    const set = await change(kind, { name: 'zz-car', nameUk: ' ЗЗ-Авто ' });
    expect(set.statusCode).toBe(200);
    expect(set.json()).toMatchObject({ name: 'ZZ-Car', nameUk: 'ЗЗ-Авто' });
    expect(await ukrainian(kind)).toEqual([{ name: 'ZZ-Car', name_uk: 'ЗЗ-Авто' }]);

    const cleared = await change(kind, { name: 'ZZ-Car', nameUk: ' ' });
    expect(cleared.json()).toMatchObject({ name: 'ZZ-Car', nameUk: null });
    expect(await ukrainian(kind)).toEqual([{ name: 'ZZ-Car', name_uk: null }]);
  });

  it('is refused above 60 characters, on a new name and on a change', async () => {
    const tooLong = 'ї'.repeat(61);
    const added = await add(kind, { name: 'ZZ-Car', nameUk: tooLong });
    await add(kind, { name: 'ZZ-Bus' });
    const changed = await change(kind, { name: 'ZZ-Bus', nameUk: tooLong });

    for (const res of [added, changed]) {
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toMatchObject({ reason: 'name_too_long', params: { max: 60 } });
    }
    expect(await ukrainian(kind)).toEqual([{ name: 'ZZ-Bus', name_uk: null }]);
  });

  it('answers 404 for a name of someone else and leaves it alone', async () => {
    await add(kind, { name: 'ZZ-Car' }, await signIn(app, bob));

    const res = await change(kind, { name: 'ZZ-Car', nameUk: 'ЗЗ-Авто' });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.reason).toBe(
      kind === 'categories' ? 'category_missing' : 'label_missing',
    );
    expect(await ukrainian(kind)).toEqual([{ name: 'ZZ-Car', name_uk: null }]);
  });

  it('refuses a change that names nothing to change', async () => {
    await add(kind, { name: 'ZZ-Car' });

    expect((await change(kind, { name: 'ZZ-Car' })).statusCode).toBe(400);
  });
});

describe('PATCH /api/categories', () => {
  const pick = (name: string, icon: unknown) => change('categories', { name, icon });

  async function icons(): Promise<unknown[]> {
    const { rows } = await pool.query('SELECT user_id, icon FROM categories ORDER BY id');
    return rows;
  }

  it('sets the icon of a category in any spelling, then clears it', async () => {
    await add('categories', { name: 'ZZ-Car' });

    const set = await pick('zz-car', 'car-side');
    expect(set.statusCode).toBe(200);
    expect(set.json()).toEqual({ name: 'ZZ-Car', icon: 'car-side', nameUk: null });
    expect(await icons()).toEqual([{ user_id: alice.id, icon: 'car-side' }]);

    expect((await pick('ZZ-Car', null)).json()).toEqual({
      name: 'ZZ-Car',
      icon: null,
      nameUk: null,
    });
    expect(await icons()).toEqual([{ user_id: alice.id, icon: null }]);
  });

  it.each(['Car', '<svg>', '', 'a'.repeat(41), 7])('refuses the icon %j', async (icon) => {
    await add('categories', { name: 'ZZ-Car' });

    expect((await pick('ZZ-Car', icon)).statusCode).toBe(400);
    expect(await icons()).toEqual([{ user_id: alice.id, icon: null }]);
  });

  it('answers 404 for a category of someone else and leaves it alone', async () => {
    await add('categories', { name: 'ZZ-Car' }, await signIn(app, bob));

    const res = await pick('ZZ-Car', 'car-side');

    expect(res.statusCode).toBe(404);
    expect(res.json().error.reason).toBe('category_missing');
    expect(await icons()).toEqual([{ user_id: bob.id, icon: null }]);
  });

  it('leaves the field that the change does not name', async () => {
    await add('categories', { name: 'ZZ-Car', nameUk: 'ЗЗ-Авто' });

    expect((await pick('ZZ-Car', 'car-side')).json()).toEqual({
      name: 'ZZ-Car',
      icon: 'car-side',
      nameUk: 'ЗЗ-Авто',
    });
    expect((await change('categories', { name: 'ZZ-Car', nameUk: null })).json()).toEqual({
      name: 'ZZ-Car',
      icon: 'car-side',
      nameUk: null,
    });
  });

  it('changes a sheet category that no record has stored yet', async () => {
    const res = await change('categories', { name: 'daily', nameUk: 'ЗЗ-Щодня' });

    expect(res.json()).toEqual({ name: 'daily', icon: null, nameUk: 'ЗЗ-Щодня' });
    expect(await ukrainian('categories')).toEqual([{ name: 'daily', name_uk: 'ЗЗ-Щодня' }]);
  });
});
