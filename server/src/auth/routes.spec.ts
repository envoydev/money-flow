import type { FastifyInstance } from 'fastify';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { authPlugin } from './routes.ts';

const pool = createTestPool();
let app: FastifyInstance;
let alice: TestUser;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 2 });
});

beforeEach(async () => {
  await truncateUsers(pool);
  alice = await createTestUser(pool, 'alice');
  app = createBaseApp();
  await app.register(authPlugin, { pool });
  await app.register(async (sibling) => {
    sibling.get('/api/sibling', { onRequest: sibling.requireAuth }, async (request) => ({
      userId: request.auth?.user.id,
    }));
  });
  await app.ready();
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

function cookie(res: LightMyRequestResponse, name: string) {
  return res.cookies.find((c) => c.name === name);
}

async function login(username = 'alice', password = alice.password) {
  return app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
}

async function session() {
  const res = await login();
  const token = cookie(res, 'mf_session')?.value ?? '';
  const xsrf = cookie(res, 'XSRF-TOKEN')?.value ?? '';
  return { token, xsrf };
}

describe('POST /api/auth/login', () => {
  it('returns the user and sets both cookies with the contract attributes', async () => {
    const res = await login();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ user: { id: alice.id, username: 'alice', name: 'alice' } });
    expect(cookie(res, 'mf_session')).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      path: '/api',
      maxAge: 2592000,
    });
    expect(cookie(res, 'XSRF-TOKEN')).toMatchObject({
      secure: true,
      sameSite: 'Strict',
      path: '/',
      maxAge: 2592000,
    });
    expect(cookie(res, 'XSRF-TOKEN')?.httpOnly).toBeFalsy();
    expect(cookie(res, 'mf_session')?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('stores only a hash of the session token', async () => {
    const { token } = await session();
    const { rows } = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM sessions WHERE token_hash = convert_to($1, 'UTF8')",
      [token],
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('answers a wrong password and an unknown user with the same 401 body', async () => {
    const wrong = await login('alice', 'not the password at all');
    const unknown = await login('nobody', 'not the password at all');
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json());
    expect(wrong.json().error.code).toBe('invalid_credentials');
  });

  it('accepts the username with other case and spaces', async () => {
    expect((await login('  Alice ')).statusCode).toBe(200);
  });

  it('deletes the user expired sessions at login', async () => {
    await session();
    await pool.query("UPDATE sessions SET expires_at = now() - interval '1 day'");
    await session();
    const { rows } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM sessions');
    expect(rows[0]?.n).toBe(1);
  });

  it('limits a username to 5 attempts a minute, whatever its spelling', async () => {
    for (const name of [' Alice', 'alice ', 'ALICE', 'alice', 'Alice']) {
      expect((await login(name, 'wrong password here')).statusCode).toBe(401);
    }
    const sixth = await login('alice');
    expect(sixth.statusCode).toBe(429);
    expect(sixth.json().error.code).toBe('rate_limited');
  });

  it('rejects an extra property', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'alice', password: alice.password, admin: true },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('GET /api/auth/me', () => {
  it('returns the signed-in user', async () => {
    const { token, xsrf } = await session();
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      cookies: { mf_session: token, 'XSRF-TOKEN': xsrf },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ user: { id: alice.id, username: 'alice', name: 'alice' } });
    expect(cookie(res, 'XSRF-TOKEN')).toBeUndefined();
  });

  it('answers 401 unauthenticated without a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('unauthenticated');
  });

  it('answers 401 and clears both cookies for an expired session', async () => {
    const { token, xsrf } = await session();
    await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      cookies: { mf_session: token, 'XSRF-TOKEN': xsrf },
    });
    expect(res.statusCode).toBe(401);
    expect(cookie(res, 'mf_session')?.maxAge).toBe(0);
    expect(cookie(res, 'XSRF-TOKEN')?.maxAge).toBe(0);
  });

  it('renews a session used a day or more after its last renewal to 30 days', async () => {
    const { token, xsrf } = await session();
    await pool.query("UPDATE sessions SET expires_at = now() + interval '28 days'");
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      cookies: { mf_session: token, 'XSRF-TOKEN': xsrf },
    });
    expect(res.statusCode).toBe(200);
    expect(cookie(res, 'mf_session')).toMatchObject({ value: token, maxAge: 2592000 });
    expect(cookie(res, 'XSRF-TOKEN')).toMatchObject({ value: xsrf, maxAge: 2592000 });
    const { rows } = await pool.query<{ days: number }>(
      'SELECT round(extract(epoch FROM expires_at - now()) / 86400)::int AS days FROM sessions',
    );
    expect(rows[0]?.days).toBe(30);
  });

  it('leaves a session renewed less than a day ago as it is', async () => {
    const { token, xsrf } = await session();
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      cookies: { mf_session: token, 'XSRF-TOKEN': xsrf },
    });
    expect(res.statusCode).toBe(200);
    expect(cookie(res, 'mf_session')).toBeUndefined();
  });

  it('mints a new XSRF token when the cookie is gone, and logout accepts it', async () => {
    const { token } = await session();
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      cookies: { mf_session: token },
    });
    const fresh = cookie(me, 'XSRF-TOKEN')?.value ?? '';
    expect(fresh).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const out = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: { mf_session: token, 'XSRF-TOKEN': fresh },
      headers: { 'x-xsrf-token': fresh },
    });
    expect(out.statusCode).toBe(204);
  });
});

describe('POST /api/auth/logout', () => {
  it('answers 403 csrf_failed without the XSRF header', async () => {
    const { token, xsrf } = await session();
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: { mf_session: token, 'XSRF-TOKEN': xsrf },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('csrf_failed');
  });

  it('answers 403 for a wrong XSRF header', async () => {
    const { token, xsrf } = await session();
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: { mf_session: token, 'XSRF-TOKEN': xsrf },
      headers: { 'x-xsrf-token': 'x'.repeat(43) },
    });
    expect(res.statusCode).toBe(403);
  });

  it('ends the session with the header, and the row is gone', async () => {
    const { token, xsrf } = await session();
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: { mf_session: token, 'XSRF-TOKEN': xsrf },
      headers: { 'x-xsrf-token': xsrf },
    });
    expect(res.statusCode).toBe(204);
    expect(cookie(res, 'mf_session')?.maxAge).toBe(0);
    const { rows } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM sessions');
    expect(rows[0]?.n).toBe(0);
  });

  it('answers 401 and clears both cookies without a session', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/logout' });
    expect(res.statusCode).toBe(401);
    expect(cookie(res, 'mf_session')?.maxAge).toBe(0);
    expect(cookie(res, 'XSRF-TOKEN')?.maxAge).toBe(0);
  });
});

describe('the guard decorator', () => {
  it('reaches a sibling plugin registered after the auth plugin', async () => {
    const { token } = await session();
    const res = await app.inject({
      method: 'GET',
      url: '/api/sibling',
      cookies: { mf_session: token },
    });
    expect(res.json()).toEqual({ userId: alice.id });
    expect((await app.inject({ method: 'GET', url: '/api/sibling' })).statusCode).toBe(401);
  });
});
