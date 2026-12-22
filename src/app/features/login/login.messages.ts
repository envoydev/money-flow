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
    errorPrefix: CORE_MESSAGES.uk.errorPrefix,
  },
});
