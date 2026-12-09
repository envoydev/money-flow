import { translations } from './i18n';

export const TITLE_MESSAGES = translations({
  en: {
    login: 'Log in',
    period: 'Period',
    category: 'Category',
    expected: 'Expected',
    history: 'History',
    add: 'Add a record',
    record: 'Record',
    check: 'Workbook check',
    unsettled: 'Cells to settle',
    year: 'Year',
    storages: 'Storages',
    settings: 'Settings',
    budget: 'Budget',
    categories: 'Categories',
  },
  uk: {
    login: 'Вхід',
    period: 'Період',
    category: 'Категорія',
    expected: 'Очікувані',
    history: 'Історія',
    add: 'Новий запис',
    record: 'Запис',
    check: 'Перевірка таблиць',
    unsettled: 'Клітинки до опрацювання',
    year: 'Рік',
    storages: 'Сховища',
    settings: 'Налаштування',
    budget: 'Бюджет',
    categories: 'Категорії',
  },
});

export type TitleKey = keyof typeof TITLE_MESSAGES.en;

/** A route's title is a key of the table, so an unknown title fails to compile. */
export function titleKey(key: TitleKey): TitleKey {
  return key;
}

export function isTitleKey(value: string | undefined): value is TitleKey {
  return value !== undefined && Object.hasOwn(TITLE_MESSAGES.en, value);
}
