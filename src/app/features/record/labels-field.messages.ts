import { translations } from '../../core/i18n/i18n';

export const LABELS_FIELD_MESSAGES = translations({
  en: {
    labels: 'Labels',
    addALabel: 'Add a label',
    addLabel: 'Add label',
    remove: (label: string) => `Remove label ${label}`,
    tooLong: (max: number) => `Keep a label to ${max} characters.`,
    duplicate: (label: string) => `${label} is already a label of this record.`,
    tooMany: (max: number) => `A record takes at most ${max} labels.`,
  },
  uk: {
    labels: 'Мітки',
    addALabel: 'Додайте мітку',
    addLabel: 'Додати мітку',
    remove: (label: string) => `Прибрати мітку ${label}`,
    tooLong: (max: number) => `Мітка - не більше ${max} символів.`,
    duplicate: (label: string) => `${label} вже є міткою цього запису.`,
    tooMany: (max: number) => `Запис може мати не більше ${max} міток.`,
  },
});
