import { describe, expect, it } from 'vitest';
import { errorLabel, loggedError } from '../http/logged-error.ts';
import { type CreateTransport, MailError, createSmtpSender } from './sender.ts';

const FROM = 'Money Flow <zz-from@example.test>';
const MAIL = { to: 'zz@zz.test', subject: 'ZZ-subject', text: 'ZZ-text' };

const smtp = (port: number) => ({
  host: 'smtp.example.test',
  port,
  user: 'zz-mailer',
  password: 'ZZ-smtp-value',
});

function recorder(fail?: Error) {
  const options: unknown[] = [];
  const mails: unknown[] = [];
  const create: CreateTransport = (given) => {
    options.push(given);
    return {
      sendMail: async (mail) => {
        if (fail !== undefined) throw fail;
        mails.push(mail);
      },
    };
  };
  return { options, mails, create };
}

describe('createSmtpSender', () => {
  it.each([
    [465, { secure: true, requireTLS: false }],
    [587, { secure: false, requireTLS: true }],
    [25, { secure: false, requireTLS: true }],
  ])('never sends the password in clear text on port %i', (port, tls) => {
    const { options, create } = recorder();

    createSmtpSender(smtp(port), FROM, create);

    expect(options).toEqual([
      {
        host: 'smtp.example.test',
        port,
        ...tls,
        auth: { user: 'zz-mailer', pass: 'ZZ-smtp-value' },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 10_000,
        dnsTimeout: 10_000,
        logger: false,
        debug: false,
        disableFileAccess: true,
        disableUrlAccess: true,
      },
    ]);
  });

  it('sends one plain text mail from the set sender', async () => {
    const { mails, create } = recorder();

    await createSmtpSender(smtp(465), FROM, create).send(MAIL);

    expect(mails).toEqual([{ from: FROM, ...MAIL }]);
  });

  it('keeps the code of a failure and drops its text, which can hold the address', async () => {
    const refused = Object.assign(new Error('550 no mailbox zz@zz.test'), {
      code: 'EENVELOPE',
      rejected: ['zz@zz.test'],
    });
    const sender = createSmtpSender(smtp(465), FROM, recorder(refused).create);

    const error: unknown = await sender.send(MAIL).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MailError);
    expect(errorLabel(error)).toBe('MailError EENVELOPE');
    expect(JSON.stringify(loggedError(error))).not.toContain('zz@zz.test');
    expect(JSON.stringify(error)).not.toContain('zz@zz.test');
  });
});
