import { type Mail, MailError } from '../src/mail/sender.ts';

export const TEST_APP_URL = 'https://money.example.test:8443';

/** Keeps the mails in place of sending them, or fails as the real sender does. */
export function createFakeMail() {
  const sent: Mail[] = [];
  let failure: string | null = null;
  return {
    sent,
    failWith(code: string | null): void {
      failure = code;
    },
    mail: {
      ready: true,
      appUrl: TEST_APP_URL,
      sender: {
        async send(mail: Mail): Promise<void> {
          if (failure !== null) throw new MailError(failure);
          sent.push(mail);
        },
      },
    } as const,
  };
}

export function linkIn(mail: Mail | undefined): URL {
  const link = /https:\/\/\S+/.exec(mail?.text ?? '')?.[0];
  if (link === undefined) throw new Error('the mail holds no link');
  return new URL(link);
}

export function tokenIn(mail: Mail | undefined): string {
  return linkIn(mail).hash.slice(1);
}
