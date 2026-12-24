import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestPool } from '../test/db.ts';
import { buildApp } from './app.ts';

// Fastify hands over each new instance here, so buildApp needs no opening for a test.
const NEW_INSTANCE = 'fastify.initialization';

const pool = createTestPool();

afterAll(async () => {
  await pool.end();
});

async function buildAppWithRoutes() {
  const routes: { method: HTTPMethods; url: string }[] = [];
  const collect = (message: unknown) => {
    (message as { fastify: FastifyInstance }).fastify.addHook('onRoute', ({ method, url }) => {
      for (const each of [method].flat()) routes.push({ method: each, url });
    });
  };
  subscribe(NEW_INSTANCE, collect);
  try {
    const app = await buildApp({ pool, staticDir: null });
    await app.ready();
    return { app, routes };
  } finally {
    unsubscribe(NEW_INSTANCE, collect);
  }
}

describe('buildApp registers the API routes behind the session guard', () => {
  it('lets only the login, the two steps of a forgotten password and the health check answer without a session', async () => {
    const { app, routes } = await buildAppWithRoutes();
    const open: string[] = [];
    for (const { method, url } of routes) {
      const bodyless = method === 'GET' || method === 'HEAD';
      const res = await app.inject({
        method,
        url: url.replace(/:\w+/g, '1'),
        ...(bodyless ? {} : { payload: {} }),
      });
      const refused =
        res.statusCode === 401 &&
        (method === 'HEAD' || res.json().error.code === 'unauthenticated');
      if (!refused) open.push(`${method} ${url}`);
    }
    await app.close();
    expect(open.sort()).toEqual([
      'GET /api/health',
      'HEAD /api/health',
      'POST /api/auth/login',
      'POST /api/auth/password/forgot',
      'POST /api/auth/password/reset',
    ]);
  });
});
