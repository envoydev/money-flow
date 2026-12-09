import { CORE_MESSAGES } from '../../core/core.messages';
import { translations } from '../../core/i18n/i18n';

export const SETTINGS_MESSAGES = translations({
  en: {
    title: 'Settings',
    loadFailed: 'The settings could not be loaded. Reload the page to try again.',
    loading: CORE_MESSAGES.en.loading,
    startDay: 'A period starts on day',
    hint: 'This sets the periods of records you add in the app. Periods imported from your workbooks keep their sheet dates.',
    errorPrefix: CORE_MESSAGES.en.errorPrefix,
    save: 'Save',
    saved: (moved: number) => `Saved. ${moved} records moved to a new period.`,
  },
  uk: {
    title: 'Налаштування',
    loadFailed: 'Не вдалося завантажити налаштування. Оновіть сторінку, щоб спробувати ще раз.',
    loading: CORE_MESSAGES.uk.loading,
    startDay: 'Період починається з дня',
    hint: 'Це задає періоди записів, які ви додаєте в застосунку. Періоди, імпортовані з таблиць, зберігають дати своїх аркушів.',
    errorPrefix: CORE_MESSAGES.uk.errorPrefix,
    save: 'Зберегти',
    saved: (moved: number) => `Збережено. Записів перенесено в новий період: ${moved}.`,
  },
});
