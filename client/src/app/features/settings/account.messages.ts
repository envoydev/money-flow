import { CORE_MESSAGES } from '../../core/core.messages';
import { translations } from '../../core/i18n/i18n';
import { SETTINGS_MESSAGES } from './settings.messages';

export const EMAIL_MESSAGES = translations({
  en: {
    title: 'Email',
    loading: CORE_MESSAGES.en.loading,
    loadFailed: 'The email could not be loaded.',
    hint: 'If you forget your password, a link to set a new one goes to this email.',
    none: 'No email yet.',
    confirmed: (email: string) => `Your email: ${email}`,
    waiting: (email: string) => `Not confirmed yet: ${email}`,
    waitingHint:
      'Open the link in the mail to confirm it. The link works for 24 hours. For a new link, save the same address again.',
    notSetUp: 'Email is not set up on the server, so you cannot save an address.',
    keys: 'Missing or wrong keys:',
    email: 'Email',
    emailBlank: 'Enter your email.',
    currentPassword: 'Current password',
    currentPasswordBlank: 'Enter your current password.',
    save: 'Save email',
    remove: 'Remove email',
    linkSent: 'Saved. We sent a link to the address.',
    alreadyConfirmed: 'This address is confirmed already.',
    linkFailed: 'The address is saved, but the mail could not be sent. Try to save it again later.',
    removed: 'The email is removed.',
    errorPrefix: CORE_MESSAGES.en.errorPrefix,
  },
  uk: {
    title: 'Адреса пошти',
    loading: CORE_MESSAGES.uk.loading,
    loadFailed: 'Не вдалося завантажити адресу пошти.',
    hint: 'Якщо ви забудете пароль, на цю адресу прийде посилання, щоб задати новий.',
    none: 'Адреси ще немає.',
    confirmed: (email: string) => `Ваша адреса: ${email}`,
    waiting: (email: string) => `Ще не підтверджено: ${email}`,
    waitingHint:
      'Щоб підтвердити адресу, відкрийте посилання з листа. Воно діє 24 години. Щоб отримати нове, збережіть ту саму адресу ще раз.',
    notSetUp: 'Пошту на сервері не налаштовано, тому зберегти адресу не можна.',
    keys: 'Відсутні або неправильні ключі:',
    email: 'Адреса пошти',
    emailBlank: 'Введіть адресу пошти.',
    currentPassword: 'Поточний пароль',
    currentPasswordBlank: 'Введіть поточний пароль.',
    save: 'Зберегти адресу',
    remove: 'Видалити адресу',
    linkSent: 'Збережено. Ми надіслали посилання на цю адресу.',
    alreadyConfirmed: 'Цю адресу вже підтверджено.',
    linkFailed: 'Адресу збережено, але лист не надіслано. Спробуйте зберегти її ще раз пізніше.',
    removed: 'Адресу видалено.',
    errorPrefix: CORE_MESSAGES.uk.errorPrefix,
  },
});

export const PASSWORD_MESSAGES = translations({
  en: {
    title: 'Password',
    currentPassword: EMAIL_MESSAGES.en.currentPassword,
    currentPasswordBlank: EMAIL_MESSAGES.en.currentPasswordBlank,
    save: 'Change password',
    changed: 'The password is changed. Your other sessions have ended.',
    errorPrefix: CORE_MESSAGES.en.errorPrefix,
  },
  uk: {
    title: 'Пароль',
    currentPassword: EMAIL_MESSAGES.uk.currentPassword,
    currentPasswordBlank: EMAIL_MESSAGES.uk.currentPasswordBlank,
    save: 'Змінити пароль',
    changed: 'Пароль змінено. Інші ваші сеанси завершено.',
    errorPrefix: CORE_MESSAGES.uk.errorPrefix,
  },
});

export const CONFIRM_EMAIL_MESSAGES = translations({
  en: {
    title: 'Confirm your email',
    sending: 'Confirming your email...',
    confirmed: 'Your email is confirmed. You can use it if you forget your password.',
    backToSettings: SETTINGS_MESSAGES.en.backToSettings,
    invalid:
      'This link does not work. It is too old or used already, or another user saved this email. Log in as that user, or save the email again in Settings.',
    errorPrefix: CORE_MESSAGES.en.errorPrefix,
  },
  uk: {
    title: 'Підтвердження пошти',
    sending: 'Підтверджуємо адресу...',
    confirmed: 'Адресу підтверджено. Вона допоможе, якщо ви забудете пароль.',
    backToSettings: SETTINGS_MESSAGES.uk.backToSettings,
    invalid:
      'Це посилання не працює. Воно застаріле чи вже використане, або цю адресу зберіг інший користувач. Увійдіть як той користувач або збережіть адресу ще раз у налаштуваннях.',
    errorPrefix: CORE_MESSAGES.uk.errorPrefix,
  },
});
