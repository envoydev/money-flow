import { timingSafeEqual } from 'node:crypto';
import type {
  FastifyReply,
  FastifyRequest,
  onRequestAsyncHookHandler,
  preHandlerAsyncHookHandler,
} from 'fastify';
import type pg from 'pg';
import { envelope } from '../http/errors.ts';
import {
  type AuthUser,
  type IssuedSession,
  SESSION_SECONDS,
  findActiveSession,
  renewSession,
  sha256,
} from './sessions.ts';

export interface AuthContext {
  readonly user: AuthUser;
  readonly sessionId: number;
}

declare module 'fastify' {
  interface FastifyInstance {
    requireAuth: onRequestAsyncHookHandler;
    limitPasswordTries: preHandlerAsyncHookHandler;
  }
  interface FastifyRequest {
    auth: AuthContext | null;
  }
}

export const SESSION_COOKIE = 'mf_session';
export const XSRF_COOKIE = 'XSRF-TOKEN';

const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/api',
} as const;
const XSRF_COOKIE_OPTIONS = {
  httpOnly: false,
  secure: true,
  sameSite: 'strict',
  path: '/',
} as const;
const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

export function setSessionCookies(reply: FastifyReply, issued: IssuedSession): void {
  reply.setCookie(SESSION_COOKIE, issued.token, {
    ...SESSION_COOKIE_OPTIONS,
    maxAge: SESSION_SECONDS,
  });
  setXsrfCookie(reply, issued.xsrf);
}

export function setXsrfCookie(reply: FastifyReply, xsrf: string): void {
  reply.setCookie(XSRF_COOKIE, xsrf, { ...XSRF_COOKIE_OPTIONS, maxAge: SESSION_SECONDS });
}

export function clearSessionCookies(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, SESSION_COOKIE_OPTIONS);
  reply.clearCookie(XSRF_COOKIE, XSRF_COOKIE_OPTIONS);
}

export function authOf(request: FastifyRequest): AuthContext {
  if (!request.auth) throw new Error('route reached without the auth guard');
  return request.auth;
}

function xsrfMatches(header: unknown, storedHash: Buffer): boolean {
  if (typeof header !== 'string' || header.length === 0) return false;
  const given = sha256(header);
  return given.length === storedHash.length && timingSafeEqual(given, storedHash);
}

export function createGuard(pool: pg.Pool): onRequestAsyncHookHandler {
  return async function requireAuth(request, reply) {
    const token = request.cookies[SESSION_COOKIE];
    const session = token ? await findActiveSession(pool, token) : null;
    if (!session) {
      clearSessionCookies(reply);
      return reply.code(401).send(envelope('unauthenticated', 'Sign in to continue.'));
    }
    request.auth = { user: session.user, sessionId: session.sessionId };
    if (
      !SAFE_METHODS.has(request.method) &&
      !xsrfMatches(request.headers['x-xsrf-token'], session.xsrfHash)
    ) {
      request.log.warn({ userId: session.user.id }, 'xsrf check failed');
      return reply
        .code(403)
        .send(
          envelope(
            'csrf_failed',
            'The request could not be verified. Reload the page and try again.',
          ),
        );
    }
    if (session.renewDue && token) {
      await renewSession(pool, session.sessionId);
      reply.setCookie(SESSION_COOKIE, token, {
        ...SESSION_COOKIE_OPTIONS,
        maxAge: SESSION_SECONDS,
      });
      const xsrf = request.cookies[XSRF_COOKIE];
      if (typeof xsrf === 'string' && xsrfMatches(xsrf, session.xsrfHash)) {
        setXsrfCookie(reply, xsrf);
      }
    }
    return undefined;
  };
}
