import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import type { FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type pg from 'pg';
import { inTransaction } from '../db/transaction.ts';
import { AppError } from '../http/errors.ts';
import { MAX_PASSWORD, checkNewPassword, normalizeUsername } from './credentials.ts';
import {
  CURRENT_PASSWORD_LIMIT,
  checkCurrentPassword,
  lockUserWithHash,
} from './current-password.ts';
import {
  authOf,
  clearSessionCookies,
  createGuard,
  setSessionCookies,
  setXsrfCookie,
  XSRF_COOKIE,
} from './guard.ts';
import { hashPassword, verifyPassword } from './password.ts';
import {
  createSession,
  deleteExpiredSessions,
  deleteSession,
  findLoginUser,
  replacePassword,
  replaceXsrf,
} from './sessions.ts';

export interface AuthPluginOptions {
  readonly pool: pg.Pool;
}

interface LoginBody {
  readonly username: string;
  readonly password: string;
}

const loginSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['username', 'password'],
    properties: {
      username: { type: 'string', minLength: 1, maxLength: 64 },
      password: { type: 'string', minLength: 1, maxLength: MAX_PASSWORD },
    },
  },
} as const;

interface PasswordBody {
  readonly currentPassword: string;
  readonly newPassword: string;
}

const passwordSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['currentPassword', 'newPassword'],
    properties: {
      currentPassword: { type: 'string', minLength: 1, maxLength: MAX_PASSWORD },
      newPassword: { type: 'string' },
    },
  },
} as const;

function loginRateKey(request: FastifyRequest): string {
  const body = request.body;
  const username =
    typeof body === 'object' &&
    body !== null &&
    'username' in body &&
    typeof body.username === 'string'
      ? normalizeUsername(body.username)
      : '';
  return `${request.ip}|${username}`;
}

function invalidCredentials(): AppError {
  return new AppError(401, 'invalid_credentials', 'The username or password is wrong.', null);
}

export const authPlugin = fp<AuthPluginOptions>(
  async (app, { pool }) => {
    await app.register(cookie);
    await app.register(rateLimit, { global: false, hook: 'preHandler' });
    app.decorate('requireAuth', createGuard(pool));
    app.decorate('limitPasswordTries', app.rateLimit(CURRENT_PASSWORD_LIMIT));
    app.decorateRequest('auth', null);

    const dummyHash = await hashPassword('timing equaliser for unknown usernames');

    app.post<{ Body: LoginBody }>(
      '/api/auth/login',
      {
        schema: loginSchema,
        config: { rateLimit: { max: 5, timeWindow: '1 minute', keyGenerator: loginRateKey } },
      },
      async (request, reply) => {
        const user = await findLoginUser(pool, normalizeUsername(request.body.username));
        if (!user) {
          await verifyPassword(dummyHash, request.body.password);
          request.log.warn({ reason: 'unknown_user' }, 'login failed');
          throw invalidCredentials();
        }
        if (!(await verifyPassword(user.passwordHash, request.body.password))) {
          request.log.warn({ reason: 'bad_password' }, 'login failed');
          throw invalidCredentials();
        }
        await deleteExpiredSessions(pool, user.id);
        const session = await createSession(pool, user);
        if (!session) {
          request.log.warn({ reason: 'password_changed' }, 'login failed');
          throw invalidCredentials();
        }
        setSessionCookies(reply, session);
        request.log.info({ userId: user.id }, 'login succeeded');
        return { user: { id: user.id, username: user.username, name: user.name } };
      },
    );

    app.get('/api/auth/me', { onRequest: app.requireAuth }, async (request, reply) => {
      const auth = authOf(request);
      if (!request.cookies[XSRF_COOKIE]) {
        setXsrfCookie(reply, await replaceXsrf(pool, auth.sessionId));
        request.log.info({ userId: auth.user.id }, 'xsrf token re-issued');
      }
      return { user: auth.user };
    });

    app.post('/api/auth/logout', { onRequest: app.requireAuth }, async (request, reply) => {
      const auth = authOf(request);
      await deleteSession(pool, auth.sessionId);
      clearSessionCookies(reply);
      request.log.info({ userId: auth.user.id }, 'logout');
      return reply.code(204).send();
    });

    app.put<{ Body: PasswordBody }>(
      '/api/auth/password',
      {
        onRequest: app.requireAuth,
        schema: passwordSchema,
        preHandler: app.limitPasswordTries,
      },
      async (request, reply) => {
        const { sessionId, user } = authOf(request);
        const { currentPassword, newPassword } = request.body;
        checkNewPassword(newPassword);
        const checked = await checkCurrentPassword(pool, user.id, currentPassword, request.log);
        const hash = await hashPassword(newPassword);
        const endedSessions = await inTransaction(pool, async (client) => {
          await lockUserWithHash(client, user.id, checked);
          return replacePassword(client, user.id, hash, sessionId);
        });
        request.log.info({ userId: user.id, endedSessions }, 'password changed');
        return reply.code(204).send();
      },
    );
  },
  { name: 'auth' },
);
