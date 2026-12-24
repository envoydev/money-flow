import type { Mail, MailLanguage } from '../mail/sender.ts';

/** The token stands after `#`, the part of an address that a browser never sends to a server. */
export function confirmMail(
  to: string,
  language: MailLanguage,
  appUrl: string,
  token: string,
): Mail {
  const link = `${appUrl}/confirm-email#${token}`;
  if (language === 'uk') {
    return {
      to,
      subject: 'Підтвердьте свою електронну пошту для Money Flow',
      text: [
        'Щоб підтвердити цю електронну пошту для Money Flow, увійдіть у застосунок і відкрийте посилання:',
        link,
        'Посилання працює один раз. Воно діє 24 години.',
        'Якщо ви не додавали цю пошту, нічого не робіть.',
      ].join('\n\n'),
    };
  }
  return {
    to,
    subject: 'Confirm your email for Money Flow',
    text: [
      'To confirm this email for Money Flow, sign in to the app and open this link:',
      link,
      'The link works once, for 24 hours.',
      'If you did not add this email, do nothing.',
    ].join('\n\n'),
  };
}
