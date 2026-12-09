import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../test/db.ts';
import { buildApp } from './app.ts';
import { migrate } from './db/migrate.ts';

const pool = createTestPool();
let app: FastifyInstance | undefined;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 4 });
});

afterEach(async () => {
  await app?.close();
  app = undefined;
});

afterAll(async () => {
  await pool.end();
});

describe('buildApp registers the API routes behind the session guard', () => {
  it.each([
    ['GET', '/api/storages'],
    ['POST', '/api/storages'],
    ['POST', '/api/moves'],
    ['GET', '/api/totals?year=2026'],
    ['POST', '/api/categories'],
    ['POST', '/api/labels'],
    ['GET', '/api/budget?month=2026-11'],
    ['PUT', '/api/budget/plans'],
  ] as const)('answers %s %s without a session with 401', async (method, url) => {
    app = await buildApp({ pool, staticDir: null });
    await app.ready();
    const res = await app.inject({ method, url, ...(method === 'GET' ? {} : { payload: {} }) });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('unauthenticated');
  });
});
