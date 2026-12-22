import { createServer } from 'node:https';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
  type RouteHandlerMethod,
} from 'fastify';
import { AppError, envelope, mapStatus } from './errors.ts';
import { loggedError } from './logged-error.ts';
import { pgErrorOf } from './validation.ts';

export interface BaseAppOptions {
  readonly notFound?: RouteHandlerMethod;
  readonly logger?: FastifyServerOptions['logger'];
  readonly https?: { readonly cert: Buffer; readonly key: Buffer };
}

const BODY_LIMIT = 16 * 1024;

const REDACT = ['req.headers.cookie', 'req.headers["x-xsrf-token"]', 'res.headers["set-cookie"]'];

function isSchemaRefusal(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'validation' in error;
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('statusCode' in error)) return undefined;
  return typeof error.statusCode === 'number' ? error.statusCode : undefined;
}

function badUrl(_error: Error, _request: FastifyRequest, reply: FastifyReply): void {
  reply.code(400).send(envelope('validation_failed', 'The request URL is not valid.'));
}

function httpsFactory(tls: { readonly cert: Buffer; readonly key: Buffer }) {
  return (handler: Parameters<typeof createServer>[1]) =>
    createServer({ cert: tls.cert, key: tls.key }, handler);
}

/** A query can hold a search text, which is private money data, so only the path is logged. */
function loggedRequest(request: FastifyRequest) {
  return {
    method: request.method,
    url: request.url.replace(/\?.*$/s, ''),
    host: request.host,
    remoteAddress: request.ip,
    remotePort: request.socket.remotePort ?? 0,
  };
}

function holdsNul(value: unknown): boolean {
  const open: unknown[] = [value];
  while (open.length > 0) {
    const next = open.pop();
    if (typeof next === 'string' && next.includes('\0')) return true;
    if (typeof next === 'object' && next !== null) open.push(...Object.values(next));
  }
  return false;
}

export function createBaseApp(opts: BaseAppOptions = {}): FastifyInstance {
  const logger: Exclude<FastifyServerOptions['logger'], undefined> =
    opts.logger === undefined || opts.logger === false
      ? false
      : {
          ...(typeof opts.logger === 'object' ? opts.logger : {}),
          redact: REDACT,
          serializers: { req: loggedRequest, err: loggedError },
        };
  const app = Fastify({
    logger,
    bodyLimit: BODY_LIMIT,
    trustProxy: false,
    frameworkErrors: badUrl,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
    ...(opts.https ? { serverFactory: httpsFactory(opts.https) } : {}),
  });

  app.removeContentTypeParser('text/plain');

  app.addHook('preValidation', async (request) => {
    if (holdsNul(request.body) || holdsNul(request.query)) {
      throw new AppError(
        400,
        'validation_failed',
        'A text must not hold a NUL character.',
        'request_invalid',
      );
    }
  });

  app.addHook('onSend', async (_request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('X-Robots-Tag', 'noindex, nofollow');
  });

  app.setErrorHandler(async (error, request, reply) => {
    if (error instanceof AppError) {
      const constraint = pgErrorOf(error.cause)?.constraint;
      request.log.info(
        {
          code: error.code,
          reason: error.reason,
          ...(constraint === undefined ? {} : { constraint }),
        },
        'request refused',
      );
      return reply
        .code(error.statusCode)
        .send(envelope(error.code, error.message, error.reason, error.params));
    }
    const status = statusOf(error);
    if (status === 403) {
      return reply.code(404).send(envelope('not_found', 'Not found.'));
    }
    const mapped = status === undefined ? undefined : mapStatus(status);
    if (status !== undefined && mapped) {
      const reason = isSchemaRefusal(error) ? 'request_invalid' : null;
      request.log.info({ code: mapped.code, reason }, 'request refused');
      return reply.code(status).send(envelope(mapped.code, mapped.message, reason));
    }
    request.log.error({ err: error }, 'request failed');
    return reply.code(500).send(envelope('internal', 'Something went wrong on the server.'));
  });

  app.setNotFoundHandler(
    opts.notFound ??
      (async (_request, reply) => reply.code(404).send(envelope('not_found', 'Not found.'))),
  );

  return app;
}
