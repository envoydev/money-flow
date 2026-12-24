import type { Mail, MailLanguage } from '../mail/sender.ts';

/** The token stands after `#`, the part of an address that a browser never sends to a server. */
export function resetMail(to: string, language: MailLanguage, appUrl: string, token: string): Mail {
  const link = `${appUrl}/reset-password#${token}`;
  if (language === 'uk') {
    return {
      to,
      subject: 'Новий пароль для Money Flow',
      text: [
        'Щоб задати новий пароль для Money Flow, відкрийте посилання:',
        link,
        'Посилання працює один раз. Воно діє 30 хвилин.',
        'Якщо ви про це не просили, нічого не робіть: ваш пароль не зміниться.',
      ].join('\n\n'),
    };
  }
  return {
    to,
    subject: 'Set a new password for Money Flow',
    text: [
      'To set a new password for Money Flow, open this link:',
      link,
      'The link works once, for 30 minutes.',
      'If you did not ask for this, do nothing: your password does not change.',
    ].join('\n\n'),
  };
}
