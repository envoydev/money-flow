import { CORE_MESSAGES } from '../../core/core.messages';
import { translations } from '../../core/i18n/i18n';

export const BLOCK_MESSAGES = translations({
  en: {
    records: (count: number) => `${count} records`,
    addTo: (title: string) => `Add to ${title}`,
    summary: 'Sums of this category',
    loadFailed: 'The records could not be loaded. Reload the page to try again.',
    periodsFailed: 'The periods could not be loaded. Reload the page to try again.',
    loading: CORE_MESSAGES.en.loading,
    empty: 'No records in this category for this period.',
    showMore: 'Show more',
  },
  uk: {
    records: (count: number) => `Записів: ${count}`,
    addTo: (title: string) => `Додати до «${title}»`,
    summary: 'Суми цієї категорії',
    loadFailed: 'Не вдалося завантажити записи. Оновіть сторінку, щоб спробувати ще раз.',
    periodsFailed: 'Не вдалося завантажити періоди. Оновіть сторінку, щоб спробувати ще раз.',
    loading: CORE_MESSAGES.uk.loading,
    empty: 'У цій категорії ще немає записів за цей період.',
    showMore: 'Показати ще',
  },
});
