import { CORE_MESSAGES } from '../../core/core.messages';
import { translations } from '../../core/i18n/i18n';

export const LOGIN_MESSAGES = translations({
  en: {
    tagline: 'Your money in one calm place.',
    title: 'Log in',
    sessionEnded: 'Your session ended - log in again.',
    username: 'Username',
    password: 'Password',
    submit: 'Log in',
    enterBoth: 'Enter your username and password.',
    forgot: 'Forgot password?',
    passwordSet: 'The new password is set. Log in with it.',
    errorPrefix: CORE_MESSAGES.en.errorPrefix,
  },
  uk: {
    tagline: 'Ваші гроші в одному спокійному місці.',
    title: 'Вхід',
    sessionEnded: 'Ваш сеанс завершився - увійдіть знову.',
    username: 'Імʼя користувача',
    password: 'Пароль',
    submit: 'Увійти',
    enterBoth: 'Введіть імʼя користувача й пароль.',
    forgot: 'Забули пароль?',
    passwordSet: 'Новий пароль задано. Увійдіть із ним.',
    errorPrefix: CORE_MESSAGES.uk.errorPrefix,
  },
});

export const FORGOT_MESSAGES = translations({
  en: {
    title: 'Forgot password',
    intro: 'Enter the email that you confirmed in Settings. We send a link to set a new password.',
    email: 'Email',
    emailBlank: 'Enter your email.',
    submit: 'Send the link',
    answer:
      'If this email is confirmed in Money Flow, a link is on its way. It works once, for 30 minutes.',
    backToLogin: 'Back to log in',
    errorPrefix: CORE_MESSAGES.en.errorPrefix,
  },
  uk: {
    title: 'Забули пароль',
    intro:
      'Введіть адресу пошти, яку ви підтвердили в налаштуваннях. Ми надішлемо посилання, щоб задати новий пароль.',
    email: 'Адреса пошти',
    emailBlank: 'Введіть адресу пошти.',
    submit: 'Надіслати посилання',
    answer:
      'Якщо цю адресу підтверджено в Money Flow, посилання вже в дорозі. Воно працює один раз, протягом 30 хвилин.',
    backToLogin: 'Назад до входу',
    errorPrefix: CORE_MESSAGES.uk.errorPrefix,
  },
});

export const RESET_MESSAGES = translations({
  en: {
    title: 'New password',
    submit: 'Set the password',
    done: 'The new password is set. Another user is still logged in on this device.',
    askAgain: 'Ask for a new link',
    errorPrefix: CORE_MESSAGES.en.errorPrefix,
  },
  uk: {
    title: 'Новий пароль',
    submit: 'Задати пароль',
    done: 'Новий пароль задано. На цьому пристрої досі працює інший користувач.',
    askAgain: 'Попросити нове посилання',
    errorPrefix: CORE_MESSAGES.uk.errorPrefix,
  },
});
