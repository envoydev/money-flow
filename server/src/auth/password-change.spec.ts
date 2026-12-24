import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { type SignedIn, signIn } from '../../test/session.ts';
import { TEST_PASSWORD, type TestUser, createTestUser } from '../../test/users.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { authPlugin } from './routes.ts';

const NEW_PASSWORD = 'another test password';

const pool = createTestPool();
const logged: string[] = [];
let app: FastifyInstance;
let alice: TestUser;
let here: SignedIn;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  alice = await createTestUser(pool, 'alice');
  app = createBaseApp({
    logger: { level: 'info', stream: { write: (line: string) => void logged.push(line) } },
  });
  await app.register(authPlugin, { pool });
  await app.ready();
  here = await signIn(app, alice);
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

function change(newPassword: string, currentPassword = TEST_PASSWORD, as = here) {
  return app.inject({
    method: 'PUT',
    url: '/api/auth/password',
    cookies: as.cookies,
    headers: as.headers,
    payload: { currentPassword, newPassword },
  });
}

async function meStatus(as: SignedIn): Promise<number> {
  const res = await app.inject({ method: 'GET', url: '/api/auth/me', cookies: as.cookies });
  return res.statusCode;
}

async function loginStatus(username: string, password: string): Promise<number> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username, password },
  });
  return res.statusCode;
}

describe('PUT /api/auth/password', () => {
  it('keeps this session, ends the others of the user, and only the new password works', async () => {
    const bob = await createTestUser(pool, 'bob');
    const there = await signIn(app, alice);
    const asBob = await signIn(app, bob);

    expect((await change(NEW_PASSWORD)).statusCode).toBe(204);

    expect(await meStatus(here)).toBe(200);
    expect(await meStatus(there)).toBe(401);
    expect(await meStatus(asBob)).toBe(200);
    expect(await loginStatus('alice', NEW_PASSWORD)).toBe(200);
    expect(await loginStatus('alice', TEST_PASSWORD)).toBe(401);
    expect(await loginStatus('bob', TEST_PASSWORD)).toBe(200);
  });

  it('changes nothing with a wrong current password, and stops the sixth try in a minute', async () => {
    const there = await signIn(app, alice);
    for (let tries = 0; tries < 5; tries += 1) {
      const res = await change(NEW_PASSWORD, 'ZZ-wrong');
      expect(res.statusCode).toBe(401);
      expect(res.json().error).toMatchObject({
        code: 'invalid_credentials',
        reason: 'current_password_wrong',
      });
    }

    expect((await change(NEW_PASSWORD)).statusCode).toBe(429);
    expect(await meStatus(there)).toBe(200);
    expect(await loginStatus('alice', TEST_PASSWORD)).toBe(200);
  });

  it('refuses 11 characters with the shortest length, and 257 characters', async () => {
    const short = await change('x'.repeat(11));
    const long = await change('x'.repeat(257));

    expect(short.statusCode).toBe(400);
    expect(short.json().error).toMatchObject({ reason: 'password_too_short', params: { min: 12 } });
    expect(long.statusCode).toBe(400);
    expect(long.json().error.reason).toBe('request_invalid');
    expect(await loginStatus('alice', TEST_PASSWORD)).toBe(200);
  });

  it.each([12, 256])('takes %i characters', async (length) => {
    expect((await change('x'.repeat(length))).statusCode).toBe(204);
    expect(await loginStatus('alice', 'x'.repeat(length))).toBe(200);
  });

  it('lets one of two changes at once win', async () => {
    const both = await Promise.all([change(NEW_PASSWORD), change('a third test password')]);

    expect(both.map((res) => res.statusCode).sort()).toEqual([204, 401]);
  });

  it('ends the waiting reset links of the user', async () => {
    await pool.query(
      `WITH added AS (
         INSERT INTO user_emails (user_id, email, confirmed_at)
         VALUES ($1, 'zz-a@example.test', now()) RETURNING id
       )
       INSERT INTO password_resets (email_id, token_hash, expires_at)
       SELECT id, $2, now() + interval '30 minutes' FROM added`,
      [alice.id, Buffer.alloc(32, 1)],
    );

    await change(NEW_PASSWORD);

    expect((await pool.query('SELECT 1 FROM password_resets')).rows).toEqual([]);
    expect((await pool.query('SELECT 1 FROM user_emails')).rows).toHaveLength(1);
  });

  it('holds no password in the log of all the tests above', () => {
    const log = logged.join('');

    expect(log).toContain('password changed');
    expect(log).toContain('wrong current password');
    for (const password of [TEST_PASSWORD, NEW_PASSWORD, 'ZZ-wrong', 'xxxxxxxxxxx']) {
      expect(log).not.toContain(password);
    }
  });
});
