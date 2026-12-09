import { translations } from '../i18n/i18n';

export const RECORD_LIST_MESSAGES = translations({
  en: {
    date: 'Date',
    description: 'Description',
    category: 'Category',
    type: 'Type',
    amount: 'Amount',
    noDay: 'no day',
    notPaid: 'not paid',
    moveOut: 'Move out',
    moveIn: 'Move in',
    moneyBack: (direction: string) => `${direction} (money back)`,
  },
  uk: {
    date: 'Дата',
    description: 'Опис',
    category: 'Категорія',
    type: 'Тип',
    amount: 'Сума',
    noDay: 'без дня',
    notPaid: 'не сплачено',
    moveOut: 'Переміщення з',
    moveIn: 'Переміщення до',
    moneyBack: (direction: string) => `${direction} (повернення)`,
  },
});
