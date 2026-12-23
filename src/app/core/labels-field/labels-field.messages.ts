import { translations } from '../i18n/i18n';

export const LABELS_FIELD_MESSAGES = translations({
  en: {
    labels: 'Labels',
    addALabel: 'Add a label',
    addLabel: 'Add label',
    remove: (label: string) => `Remove label ${label}`,
    shared: 'Two or more labels have this name. Pick one from the list.',
    tooLong: (max: number) => `Keep a label to ${max} characters.`,
    duplicate: (label: string) => `${label} is already a label of this record.`,
    tooMany: (max: number) => `A record takes at most ${max} labels.`,
  },
  uk: {
    labels: 'Мітки',
    addALabel: 'Додайте мітку',
    addLabel: 'Додати мітку',
    remove: (label: string) => `Прибрати мітку ${label}`,
    shared: 'Цю назву мають кілька міток. Виберіть одну зі списку.',
    tooLong: (max: number) => `Мітка - не більше ${max} символів.`,
    duplicate: (label: string) => `${label} вже є міткою цього запису.`,
    tooMany: (max: number) => `Запис може мати не більше ${max} міток.`,
  },
});
