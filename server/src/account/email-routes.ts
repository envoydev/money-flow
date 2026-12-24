import fp from 'fastify-plugin';
import type pg from 'pg';
import { MAX_PASSWORD } from '../auth/credentials.ts';
import { checkCurrentPassword } from '../auth/current-password.ts';
import { authOf } from '../auth/guard.ts';
import { AppError } from '../http/errors.ts';
import { errorLabel } from '../http/logged-error.ts';
import { isEmailAddress } from '../mail/address.ts';
import { type AppMail, MAIL_LANGUAGES, type MailLanguage } from '../mail/sender.ts';
import { confirmMail } from './confirm-mail.ts';
import { confirmEmail, readEmails, removeEmails, saveEmail } from './emails.ts';
import { emailNotSetUp, linkInvalid } from './refusals.ts';

export interface EmailPluginOptions {
  readonly pool: pg.Pool;
  readonly mail: AppMail;
}

interface SaveBody {
  readonly email: string;
  readonly currentPassword: string;
  readonly language: MailLanguage;
}

const saveSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['email', 'currentPassword', 'language'],
    properties: {
      email: { type: 'string', maxLength: 1000 },
      currentPassword: { type: 'string', minLength: 1, maxLength: MAX_PASSWORD },
      language: { type: 'string', enum: MAIL_LANGUAGES },
    },
  },
} as const;

const confirmSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['token'],
    properties: { token: { type: 'string', maxLength: 1000 } },
  },
} as const;

export const emailPlugin = fp<EmailPluginOptions>(
  async (app, { pool, mail }) => {
    const state = async (userId: number) => ({
      ...(await readEmails(pool, userId)),
      mail: { ready: mail.ready, missingKeys: mail.ready ? [] : mail.keys },
    });

    app.get('/api/account/email', { onRequest: app.requireAuth }, async (request) =>
      state(authOf(request).user.id),
    );

    app.put<{ Body: SaveBody }>(
      '/api/account/email',
      {
        onRequest: app.requireAuth,
        schema: saveSchema,
        preHandler: app.limitPasswordTries,
      },
      async (request) => {
        const userId = authOf(request).user.id;
        if (!mail.ready) throw emailNotSetUp();
        const email = request.body.email.trim();
        if (!isEmailAddress(email)) {
          throw new AppError(400, 'validation_failed', 'This is not an email.', 'email_invalid');
        }
        const { currentPassword, language } = request.body;
        const hash = await checkCurrentPassword(pool, userId, currentPassword, request.log);
        const token = await saveEmail(pool, userId, hash, email);
        request.log.info({ userId }, 'email saved');
        let link: 'sent' | 'failed' | 'not_needed' = 'not_needed';
        if (token !== null) {
          try {
            await mail.sender.send(confirmMail(email, language, mail.appUrl, token));
            link = 'sent';
          } catch (error) {
            request.log.warn({ userId, error: errorLabel(error) }, 'mail not sent');
            link = 'failed';
          }
        }
        return { ...(await state(userId)), link };
      },
    );

    app.delete('/api/account/email', { onRequest: app.requireAuth }, async (request, reply) => {
      const userId = authOf(request).user.id;
      await removeEmails(pool, userId);
      request.log.info({ userId }, 'email removed');
      return reply.code(204).send();
    });

    app.post<{ Body: { readonly token: string } }>(
      '/api/account/email/confirm',
      { onRequest: app.requireAuth, schema: confirmSchema },
      async (request, reply) => {
        const userId = authOf(request).user.id;
        if (!(await confirmEmail(pool, userId, request.body.token))) throw linkInvalid();
        request.log.info({ userId }, 'email confirmed');
        return reply.code(204).send();
      },
    );
  },
  { name: 'account-email', dependencies: ['auth'] },
);
