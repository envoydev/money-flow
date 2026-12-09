import { CORE_MESSAGES } from '../../core/core.messages';
import { translations } from '../../core/i18n/i18n';

export const HISTORY_MESSAGES = translations({
  en: {
    title: 'History',
    intro: 'Every record of every period, newest first.',
    filters: 'Filters',
    category: 'Category',
    allCategories: 'All categories',
    loadFailed: 'The records could not be loaded. Reload the page to try again.',
    loading: CORE_MESSAGES.en.loading,
    empty: 'No records yet.',
    showMore: 'Show more',
  },
  uk: {
    title: 'Історія',
    intro: 'Усі записи всіх періодів, найновіші першими.',
    filters: 'Фільтри',
    category: 'Категорія',
    allCategories: 'Усі категорії',
    loadFailed: 'Не вдалося завантажити записи. Оновіть сторінку, щоб спробувати ще раз.',
    loading: CORE_MESSAGES.uk.loading,
    empty: 'Записів ще немає.',
    showMore: 'Показати ще',
  },
});
