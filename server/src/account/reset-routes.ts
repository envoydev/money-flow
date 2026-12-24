import type { FastifyBaseLogger } from 'fastify';
import fp from 'fastify-plugin';
import type pg from 'pg';
import { checkNewPassword } from '../auth/credentials.ts';
import { hashPassword } from '../auth/password.ts';
import { errorLabel } from '../http/logged-error.ts';
import { isEmailAddress } from '../mail/address.ts';
import { type AppMail, MAIL_LANGUAGES, type MailLanguage } from '../mail/sender.ts';
import { emailNotSetUp, linkInvalid } from './refusals.ts';
import { resetMail } from './reset-mail.ts';
import { createReset, deleteReset, findResetUser, resetPassword } from './resets.ts';

export interface ResetPluginOptions {
  readonly pool: pg.Pool;
  readonly mail: AppMail;
}

interface ForgotBody {
  readonly email: string;
  readonly language: MailLanguage;
}

interface ResetBody {
  readonly token: string;
  readonly newPassword: string;
}

const forgotSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['email', 'language'],
    properties: {
      email: { type: 'string', maxLength: 1000 },
      language: { type: 'string', enum: MAIL_LANGUAGES },
    },
  },
} as const;

const resetSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['token', 'newPassword'],
    properties: {
      token: { type: 'string', maxLength: 1000 },
      newPassword: { type: 'string' },
    },
  },
} as const;

/** By the address of the caller, the key that the rate limiter takes when none is given. */
const CALLER_LIMIT = { max: 5, timeWindow: '1 minute' } as const;

async function sendLink(
  pool: pg.Pool,
  mail: Extract<AppMail, { ready: true }>,
  { email: typed, language }: ForgotBody,
  log: FastifyBaseLogger,
): Promise<void> {
  const email = typed.trim();
  const reset = isEmailAddress(email)
    ? await createReset(pool, email)
    : ({ refused: 'unknown_email' } as const);
  if ('refused' in reset) {
    log.info({ reason: reset.refused }, 'reset link refused');
    return;
  }
  const { userId, token } = reset;
  try {
    await mail.sender.send(resetMail(reset.email, language, mail.appUrl, token));
  } catch (error) {
    // Else three failed mails would block the next link for 30 minutes.
    await deleteReset(pool, token);
    log.warn({ userId, error: errorLabel(error) }, 'mail not sent');
    return;
  }
  log.info({ userId }, 'reset link sent');
}

export const resetPlugin = fp<ResetPluginOptions>(
  async (app, { pool, mail }) => {
    const running = new Set<Promise<void>>();
    app.addHook('onClose', async () => {
      await Promise.all(running);
    });

    app.post<{ Body: ForgotBody }>(
      '/api/auth/password/forgot',
      { schema: forgotSchema, config: { rateLimit: CALLER_LIMIT } },
      async (request, reply) => {
        if (!mail.ready) throw emailNotSetUp();
        // The answer never waits for the look-up, so its time tells nothing about the email.
        void reply.code(202).send();
        const work = sendLink(pool, mail, request.body, request.log)
          .catch((error: unknown) => {
            request.log.error({ error: errorLabel(error) }, 'reset link failed');
          })
          .finally(() => running.delete(work));
        running.add(work);
        return reply;
      },
    );

    app.post<{ Body: ResetBody }>(
      '/api/auth/password/reset',
      { schema: resetSchema, config: { rateLimit: CALLER_LIMIT } },
      async (request, reply) => {
        const { token, newPassword } = request.body;
        checkNewPassword(newPassword);
        const userId = await findResetUser(pool, token);
        if (userId === null) throw linkInvalid();
        const hash = await hashPassword(newPassword);
        if (!(await resetPassword(pool, userId, token, hash))) throw linkInvalid();
        request.log.info({ userId }, 'password reset');
        return reply.code(204).send();
      },
    );
  },
  { name: 'account-reset', dependencies: ['auth'] },
);
