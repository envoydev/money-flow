import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { authPlugin } from '../auth/routes.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { currenciesPlugin } from './routes.ts';

const pool = createTestPool();
let app: FastifyInstance;
let alice: TestUser;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 3 });
});

beforeEach(async () => {
  await truncateUsers(pool);
  alice = await createTestUser(pool, 'alice');
  app = createBaseApp();
  await app.register(authPlugin, { pool });
  await app.register(currenciesPlugin, { pool });
  await app.ready();
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

describe('GET /api/currencies', () => {
  it('answers 401 without a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/currencies' });
    expect(res.statusCode).toBe(401);
  });

  it('lists the seeded currencies sorted by code', async () => {
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'alice', password: alice.password },
    });
    const token = login.cookies.find((c) => c.name === 'mf_session')?.value ?? '';
    const res = await app.inject({
      method: 'GET',
      url: '/api/currencies',
      cookies: { mf_session: token },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      items: [
        { code: 'EUR', exponent: 2 },
        { code: 'UAH', exponent: 2 },
        { code: 'USD', exponent: 2 },
      ],
    });
  });
});
