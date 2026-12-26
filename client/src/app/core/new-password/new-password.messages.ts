import { translations } from '../i18n/i18n';

export const NEW_PASSWORD_MESSAGES = translations({
  en: {
    newPassword: 'New password',
    repeat: 'New password again',
    tooShort: (min: number) => `The new password must have at least ${min} characters.`,
    tooLong: (max: number) => `The new password must have at most ${max} characters.`,
    different: 'The two new passwords are not the same.',
  },
  uk: {
    newPassword: 'Новий пароль',
    repeat: 'Новий пароль ще раз',
    tooShort: (min: number) => `Новий пароль має містити щонайменше ${min} символів.`,
    tooLong: (max: number) => `Новий пароль має містити щонайбільше ${max} символів.`,
    different: 'Два нові паролі не збігаються.',
  },
});
