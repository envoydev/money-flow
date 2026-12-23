import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../test/db.ts';
import { signIn } from '../test/session.ts';
import { createTestUser } from '../test/users.ts';
import { buildApp } from './app.ts';
import { migrate } from './db/migrate.ts';

const pool = createTestPool();
let staticDir: string;
let app: FastifyInstance | undefined;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
  staticDir = await mkdtemp(join(tmpdir(), 'mf-static-'));
  await writeFile(join(staticDir, 'index.html'), '<!doctype html><title>Money Flow</title>');
  await writeFile(join(staticDir, 'main-abc.js'), 'console.log(1);');
});

afterEach(async () => {
  await app?.close();
  app = undefined;
});

afterAll(async () => {
  await pool.end();
  await rm(staticDir, { recursive: true, force: true });
});

async function start(deps: Partial<Parameters<typeof buildApp>[0]> = {}): Promise<FastifyInstance> {
  app = await buildApp({ pool, staticDir: null, ...deps });
  await app.ready();
  return app;
}

const html = { accept: 'text/html,application/xhtml+xml' };

describe('buildApp without a static dir', () => {
  it('answers GET / with the 404 envelope', async () => {
    const res = await (await start()).inject({ method: 'GET', url: '/', headers: html });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
  });

  it('reports health 200 when the database answers', async () => {
    const res = await (await start()).inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('reports health 503 when the database does not answer, and logs why', async () => {
    const deadPool = new pg.Pool({ host: '127.0.0.1', port: 1, connectionTimeoutMillis: 500 });
    deadPool.on('error', () => undefined);
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    try {
      const res = await (
        await start({ pool: deadPool, logger: { level: 'warn', stream } })
      ).inject({ method: 'GET', url: '/api/health' });
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe('internal');
      expect(lines.join('')).toContain('health check failed');
      expect(lines.join('')).toContain('ECONNREFUSED');
    } finally {
      await deadPool.end();
    }
  });
});

describe('buildApp with a static dir', () => {
  it.each(['/', '/records'])('serves index.html for %s with no-cache', async (url) => {
    const res = await (await start({ staticDir })).inject({ method: 'GET', url, headers: html });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<title>Money Flow</title>');
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('serves a hashed asset with a long max-age', async () => {
    const res = await (await start({ staticDir })).inject({ method: 'GET', url: '/main-abc.js' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('console.log(1);');
    expect(res.headers['cache-control']).toMatch(/max-age=31536000/);
  });

  it('answers a missing /api route with the envelope, never the index', async () => {
    const res = await (
      await start({ staticDir })
    ).inject({ method: 'GET', url: '/api/nope', headers: html });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
  });

  it('answers a missing file that does not accept HTML with the envelope', async () => {
    const res = await (await start({ staticDir })).inject({ method: 'GET', url: '/missing.js' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
  });

  it.each(['/%2e%2e/%2e%2e/etc/passwd', '/assets/..%2f..%2fpackage.json'])(
    'answers the traversal probe %s with the 404 envelope',
    async (url) => {
      const res = await (await start({ staticDir })).inject({ method: 'GET', url });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    },
  );

  it('runs login, create, list, delete and logout in one flow', async () => {
    await truncateUsers(pool);
    const instance = await start({ staticDir });
    const as = await signIn(instance, await createTestUser(pool, 'alice'));
    const created = await instance.inject({
      method: 'POST',
      url: '/api/records',
      cookies: as.cookies,
      headers: as.headers,
      payload: { occurredOn: '2026-06-01', amountMinor: 500, currency: 'UAH', direction: 'income' },
    });
    expect(created.statusCode).toBe(201);
    const listed = await instance.inject({
      method: 'GET',
      url: '/api/records',
      cookies: as.cookies,
    });
    expect(listed.json().items).toHaveLength(1);
    const removed = await instance.inject({
      method: 'DELETE',
      url: `/api/records/${created.json().id}`,
      cookies: as.cookies,
      headers: as.headers,
    });
    expect(removed.statusCode).toBe(204);
    const out = await instance.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: as.cookies,
      headers: as.headers,
    });
    expect(out.statusCode).toBe(204);
  });
});
