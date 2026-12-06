import { basename } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyRequest, RouteHandlerMethod } from 'fastify';
import { envelope } from './http/errors.ts';

const INDEX = 'index.html';

function wantsSpaPage(request: FastifyRequest): boolean {
  const path = request.url.split('?', 1)[0] ?? '';
  const accept = request.headers.accept ?? '';
  return (
    request.method === 'GET' &&
    path !== '/api' &&
    !path.startsWith('/api/') &&
    accept.includes('text/html')
  );
}

export function notFoundHandler(staticDir: string | null): RouteHandlerMethod {
  return async (request, reply) => {
    if (staticDir !== null && wantsSpaPage(request)) {
      return reply.header('Cache-Control', 'no-cache').sendFile(INDEX, { cacheControl: false });
    }
    return reply.code(404).send(envelope('not_found', 'Not found.'));
  };
}

export async function registerStatic(app: FastifyInstance, staticDir: string): Promise<void> {
  await app.register(fastifyStatic, {
    root: staticDir,
    index: false,
    allowedPath: (pathName) => !pathName.endsWith('/'),
    dotfiles: 'ignore',
    maxAge: '365d',
    immutable: true,
    setHeaders(reply, path) {
      if (basename(path) === INDEX) reply.header('Cache-Control', 'no-cache');
    },
  });
}
