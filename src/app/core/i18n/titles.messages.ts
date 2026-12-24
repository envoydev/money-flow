import { translations } from './i18n';

export const TITLE_MESSAGES = translations({
  en: {
    login: 'Log in',
    forgot: 'Forgot password',
    reset: 'New password',
    confirmEmail: 'Confirm your email',
    home: 'Home',
    transactions: 'Transactions',
    add: 'Add a record',
    record: 'Record',
    budget: 'Budget',
    bills: 'Bills',
    accounts: 'Accounts',
    savings: 'Savings',
    reports: 'Reports',
    settings: 'Settings',
    workbook: 'Compare with my sheets',
    cells: 'Sheet cells we could not read',
    categories: 'Categories',
  },
  uk: {
    login: 'Вхід',
    forgot: 'Забули пароль',
    reset: 'Новий пароль',
    confirmEmail: 'Підтвердження пошти',
    home: 'Головна',
    transactions: 'Операції',
    add: 'Новий запис',
    record: 'Запис',
    budget: 'Бюджет',
    bills: 'Платежі',
    accounts: 'Рахунки',
    savings: 'Заощадження',
    reports: 'Звіти',
    settings: 'Налаштування',
    workbook: 'Звірка з таблицями',
    cells: 'Клітинки, які не вдалося прочитати',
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
