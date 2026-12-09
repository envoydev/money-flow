import { CORE_MESSAGES } from '../../core/core.messages';
import { translations } from '../../core/i18n/i18n';

export const EXPECTED_MESSAGES = translations({
  en: {
    title: 'Expected',
    addTo: (title: string) => `Add to ${title}`,
    notPaid: (amount: string) => `Not paid ${amount}`,
    paid: (amount: string) => `Paid ${amount}`,
    loadFailed: 'These records could not be loaded. Reload the page to try again.',
    periodsFailed: 'The periods could not be loaded. Reload the page to try again.',
    loading: CORE_MESSAGES.en.loading,
    empty: (title: string) => `Nothing in ${title} for this period.`,
    showMore: 'Show more',
  },
  uk: {
    title: 'Очікувані',
    addTo: (title: string) => `Додати до «${title}»`,
    notPaid: (amount: string) => `Не сплачено ${amount}`,
    paid: (amount: string) => `Сплачено ${amount}`,
    loadFailed: 'Не вдалося завантажити ці записи. Оновіть сторінку, щоб спробувати ще раз.',
    periodsFailed: 'Не вдалося завантажити періоди. Оновіть сторінку, щоб спробувати ще раз.',
    loading: CORE_MESSAGES.uk.loading,
    empty: (title: string) => `У «${title}» нічого немає за цей період.`,
    showMore: 'Показати ще',
  },
});
