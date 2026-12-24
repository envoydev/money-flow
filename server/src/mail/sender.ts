import { type SMTPTransportOptions, type SendMailOptions, createTransport } from 'nodemailer';
import type { SmtpConfig } from '../config.ts';

export interface Mail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface MailSender {
  send(mail: Mail): Promise<void>;
}

/** The languages of the app, as the web names them. */
export const MAIL_LANGUAGES = ['en', 'uk'] as const;

export type MailLanguage = (typeof MAIL_LANGUAGES)[number];

/** `keys` names the settings that are missing or wrong. */
export type AppMail =
  | { readonly ready: true; readonly sender: MailSender; readonly appUrl: string }
  | { readonly ready: false; readonly keys: readonly string[] };

/** The library's own message can hold the address, so only its code goes on. */
export class MailError extends Error {
  override name = 'MailError';
  readonly code: string;

  constructor(code: string) {
    super('the mail was not sent');
    this.code = code;
  }
}

export type CreateTransport = (options: SMTPTransportOptions) => {
  sendMail(mail: SendMailOptions): Promise<unknown>;
};

const TLS_FROM_THE_START_PORT = 465;
const TIMEOUT_MS = 10_000;

function codeOf(error: unknown): string {
  return error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : 'unknown';
}

export function createSmtpSender(
  smtp: SmtpConfig,
  from: string,
  create: CreateTransport = createTransport,
): MailSender {
  const secure = smtp.port === TLS_FROM_THE_START_PORT;
  const transport = create({
    host: smtp.host,
    port: smtp.port,
    secure,
    requireTLS: !secure,
    auth: { user: smtp.user, pass: smtp.password },
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
    dnsTimeout: TIMEOUT_MS,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    async send({ to, subject, text }) {
      try {
        await transport.sendMail({ from, to, subject, text });
      } catch (error) {
        throw new MailError(codeOf(error));
      }
    },
  };
}
