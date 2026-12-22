import { Writable } from 'node:stream';
import type { FastifyInstance, RouteHandlerMethod } from 'fastify';
import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { createBaseApp } from './base.ts';
import { AppError } from './errors.ts';

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function build(
  register?: (instance: FastifyInstance) => void,
  notFound?: RouteHandlerMethod,
): Promise<FastifyInstance> {
  const instance = createBaseApp(notFound ? { notFound } : {});
  app = instance;
  register?.(instance);
  await instance.ready();
  return instance;
}

function withEchoRoutes(instance: FastifyInstance): void {
  instance.post(
    '/api/strict',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['amount'],
          properties: { amount: { type: 'integer' } },
        },
      },
    },
    async (request) => ({ got: request.body }),
  );
  instance.get('/api/boom', async () => {
    throw new Error('secret internals at line 42');
  });
  instance.get('/api/limited', async () => {
    throw Object.assign(new Error('Too Many Requests'), { statusCode: 429 });
  });
  instance.get('/api/plain-forbidden', async () => {
    throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  });
  instance.get('/api/forbidden', async () => {
    throw new AppError(403, 'csrf_failed', 'The request could not be verified.', null);
  });
  instance.get('/api/clash', async () => {
    throw new AppError(409, 'conflict', 'x', null);
  });
  instance.get('/api/full', async () => {
    throw new AppError(400, 'validation_failed', 'At most 20.', 'too_many_labels', { max: 20 });
  });
  instance.get('/api/plain-clash', async () => {
    throw Object.assign(new Error('Conflict'), { statusCode: 409 });
  });
}

describe('createBaseApp', () => {
  it('answers an unknown route with the not_found envelope', async () => {
    const res = await (await build()).inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'not_found', message: expect.any(String) } });
  });

  it('refuses a text/plain body with 415', async () => {
    const res = await (
      await build(withEchoRoutes)
    ).inject({
      method: 'POST',
      url: '/api/strict',
      headers: { 'content-type': 'text/plain' },
      payload: 'amount=1',
    });
    expect(res.statusCode).toBe(415);
    expect(res.json<{ error: { code: string } }>().error.code).toBe('unsupported_media_type');
  });

  it('refuses a body over 16 KiB with 413', async () => {
    const res = await (
      await build(withEchoRoutes)
    ).inject({
      method: 'POST',
      url: '/api/strict',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ amount: 1, pad: 'x'.repeat(20 * 1024) }),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json<{ error: { code: string } }>().error.code).toBe('payload_too_large');
  });

  it('refuses malformed JSON with 400 validation_failed', async () => {
    const res = await (
      await build(withEchoRoutes)
    ).inject({
      method: 'POST',
      url: '/api/strict',
      headers: { 'content-type': 'application/json' },
      payload: '{',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: { code: string } }>().error.code).toBe('validation_failed');
  });

  it('rejects an extra property instead of stripping it', async () => {
    const res = await (
      await build(withEchoRoutes)
    ).inject({
      method: 'POST',
      url: '/api/strict',
      payload: { amount: 1, extra: true },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: { code: string } }>().error.code).toBe('validation_failed');
  });

  it.each([
    ['"12"', '12'],
    ['true', true],
  ])('does not coerce %s into an integer', async (_label, amount) => {
    const res = await (
      await build(withEchoRoutes)
    ).inject({
      method: 'POST',
      url: '/api/strict',
      payload: { amount },
    });
    expect(res.statusCode).toBe(400);
  });

  it('accepts a valid body', async () => {
    const res = await (
      await build(withEchoRoutes)
    ).inject({
      method: 'POST',
      url: '/api/strict',
      payload: { amount: 12 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ got: { amount: 12 } });
  });

  it('uses the given not-found handler', async () => {
    const instance = await build(undefined, async (_request, reply) =>
      reply.code(200).send({ spa: true }),
    );
    const res = await instance.inject({ method: 'GET', url: '/somewhere' });
    expect(res.json()).toEqual({ spa: true });
  });

  it('hides a thrown error behind 500 internal with no stack', async () => {
    const res = await (await build(withEchoRoutes)).inject({ method: 'GET', url: '/api/boom' });
    expect(res.statusCode).toBe(500);
    expect(res.json<{ error: { code: string } }>().error.code).toBe('internal');
    expect(res.body).not.toContain('secret internals');
    expect(res.body).not.toContain('at ');
  });

  it('maps a plain 429 to rate_limited', async () => {
    const res = await (await build(withEchoRoutes)).inject({ method: 'GET', url: '/api/limited' });
    expect(res.statusCode).toBe(429);
    expect(res.json<{ error: { code: string } }>().error.code).toBe('rate_limited');
  });

  it('sends an AppError with its own status and code', async () => {
    const res = await (
      await build(withEchoRoutes)
    ).inject({ method: 'GET', url: '/api/forbidden' });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({
      error: { code: 'csrf_failed', message: 'The request could not be verified.' },
    });
  });

  it('sends a conflict AppError as 409 conflict', async () => {
    const res = await (await build(withEchoRoutes)).inject({ method: 'GET', url: '/api/clash' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: { code: 'conflict', message: 'x' } });
  });

  it('sends an AppError reason and its params', async () => {
    const res = await (await build(withEchoRoutes)).inject({ method: 'GET', url: '/api/full' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: {
        code: 'validation_failed',
        message: 'At most 20.',
        reason: 'too_many_labels',
        params: { max: 20 },
      },
    });
  });

  it('sends request_invalid for a body the schema refuses', async () => {
    const res = await (
      await build(withEchoRoutes)
    ).inject({ method: 'POST', url: '/api/strict', payload: { amount: 'x' } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: { code: 'validation_failed', message: expect.any(String), reason: 'request_invalid' },
    });
  });

  it('maps a plain 409 to conflict', async () => {
    const res = await (
      await build(withEchoRoutes)
    ).inject({ method: 'GET', url: '/api/plain-clash' });
    expect(res.statusCode).toBe(409);
    expect(res.json<{ error: { code: string } }>().error.code).toBe('conflict');
  });

  it('hides a plain 403 behind the not_found envelope', async () => {
    const res = await (
      await build(withEchoRoutes)
    ).inject({ method: 'GET', url: '/api/plain-forbidden' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
  });

  it('answers a malformed URL with the validation_failed envelope', async () => {
    const res = await (await build()).inject({ method: 'GET', url: '/api/%ZZ' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: { code: 'validation_failed', message: expect.any(String) },
    });
  });

  it('sets the three security headers on every response', async () => {
    const res = await (await build()).inject({ method: 'GET', url: '/api/nope' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-frame-options']).toBe('DENY');
  });

  it('tells search engines not to index any response', async () => {
    const res = await (await build()).inject({ method: 'GET', url: '/api/nope' });
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
  });
});

describe('a NUL character, which PostgreSQL cannot store', () => {
  function withTextRoutes(instance: FastifyInstance): void {
    instance.post('/api/echo', async (request) => ({ got: request.body }));
    instance.get('/api/find', async (request) => ({ got: request.query }));
  }

  it.each([
    ['a text of the body', { name: 'a\0b' }],
    ['a text inside a list of the body', { labels: ['ok', 'a\0b'] }],
  ])('refuses %s with 400', async (_where, payload) => {
    const instance = await build(withTextRoutes);

    const res = await instance.inject({ method: 'POST', url: '/api/echo', payload });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { code: 'validation_failed', reason: 'request_invalid' },
    });
  });

  it('refuses it in the query with 400', async () => {
    const instance = await build(withTextRoutes);

    expect((await instance.inject({ url: '/api/find?q=a%00b' })).statusCode).toBe(400);
  });

  it('refuses a body nested as deep as its size allows without an error of its own', async () => {
    const instance = await build(withTextRoutes);
    const depth = 7_000;

    const res = await instance.inject({
      method: 'POST',
      url: '/api/echo',
      headers: { 'content-type': 'application/json' },
      payload: `${'['.repeat(depth)}"a\\u0000b"${']'.repeat(depth)}`,
    });

    expect(res.statusCode).toBe(400);
  });
});

describe('the request log', () => {
  function loggedApp(): { instance: FastifyInstance; log: () => string } {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const instance = createBaseApp({ logger: { level: 'info', stream } });
    app = instance;
    return { instance, log: () => lines.join('') };
  }

  it('names a database error by code and constraint, never by the row it refused', async () => {
    const { instance, log } = loggedApp();
    instance.get('/api/refused', async () => {
      throw Object.assign(new pg.DatabaseError('violates check constraint', 7, 'error'), {
        code: '23514',
        constraint: 'records_amount_check',
        detail: 'Failing row contains (secret coffee, 4200).',
        where: 'secret coffee',
      });
    });
    await instance.inject({ url: '/api/refused' });

    expect(log()).toContain('"code":"23514"');
    expect(log()).toContain('"constraint":"records_amount_check"');
    expect(log()).toContain('violates check constraint');
    expect(log()).toContain('base.spec.ts');
    expect(log()).not.toContain('secret');
  });

  it('names the reason of a refusal and the constraint behind it, never the text sent', async () => {
    const { instance, log } = loggedApp();
    instance.get('/api/unknown', async () => {
      const cause = Object.assign(new pg.DatabaseError('violates foreign key', 7, 'error'), {
        code: '23503',
        constraint: 'records_storage_fkey',
        detail: 'Key (storage_id)=(secret) is not present.',
      });
      throw new AppError(400, 'validation_failed', 'Not secret.', 'storage_unknown', {}, cause);
    });
    await instance.inject({ url: '/api/unknown' });

    expect(log()).toContain('request refused');
    expect(log()).toContain('"reason":"storage_unknown"');
    expect(log()).toContain('"constraint":"records_storage_fkey"');
    expect(log()).not.toContain('secret');
  });

  it('names the reason of a body that the schema refuses', async () => {
    const { instance, log } = loggedApp();
    instance.post(
      '/api/typed',
      { schema: { body: { type: 'object', properties: { n: { type: 'integer' } } } } },
      async () => ({ ok: true }),
    );
    await instance.inject({ method: 'POST', url: '/api/typed', payload: { n: 'secret' } });

    expect(log()).toContain('"reason":"request_invalid"');
    expect(log()).not.toContain('secret');
  });

  it('keeps the cause of an error', async () => {
    const { instance, log } = loggedApp();
    instance.get('/api/wrapped', async () => {
      throw new Error('could not read', { cause: new Error('the disk is full') });
    });
    await instance.inject({ url: '/api/wrapped' });

    expect(log()).toContain('could not read');
    expect(log()).toContain('the disk is full');
  });

  it('holds the path of a request and never its query', async () => {
    const { instance, log: read } = loggedApp();
    instance.get('/api/list', async () => ({ ok: true }));
    await instance.inject({ url: '/api/list?q=secret%20coffee' });

    const log = read();
    expect(log).toContain('"url":"/api/list"');
    expect(log).toContain('"method":"GET"');
    expect(log).toContain('"remoteAddress"');
    expect(log).not.toContain('secret');
  });
});
