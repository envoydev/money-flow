import { CORE_MESSAGES } from '../../core/core.messages';
import { translations } from '../../core/i18n/i18n';

function ukrainianPlans(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;
  if (last === 1 && lastTwo !== 11) return 'план';
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return 'плани';
  return 'планів';
}

export const BUDGET_MESSAGES = translations({
  en: {
    title: 'Budget',
    addPlan: 'Add a plan',
    newPlan: 'New plan',
    loading: CORE_MESSAGES.en.loading,
    loadFailed: 'The budget could not be loaded.',
    namesFailed: 'The categories could not be loaded.',
    empty: 'No plans for this period yet. Copy last month, or add the first plan.',
    copyPlans: 'Copy plans from last month',
    copied: (count: number) => `Copied ${count} ${count === 1 ? 'plan' : 'plans'}`,
    nothingToCopy: 'No earlier month has plans to copy.',
    allCopied: 'This month already has all the plans to copy.',
    moreActions: 'More actions',
    noPlanYet: 'No plan yet',
    planned: 'Planned',
    spent: 'Spent',
    left: 'Left',
    overBy: 'Over by',
    spentOf: (spent: string, planned: string) => `${spent} of ${planned}`,
    save: 'Save',
    cancel: 'Cancel',
    category: 'Category',
    amount: 'Amount',
    currency: 'Currency',
    progress: (title: string) => `${title}: spent of the plan`,
    categoryBlank: 'Enter a category.',
    categoryTooLong: (max: number) => `At most ${max} characters.`,
    categoryReserved: "'-' is kept for records with no category.",
    errorPrefix: CORE_MESSAGES.en.errorPrefix,
  },
  uk: {
    title: 'Бюджет',
    addPlan: 'Додати план',
    newPlan: 'Новий план',
    loading: CORE_MESSAGES.uk.loading,
    loadFailed: 'Не вдалося завантажити бюджет.',
    namesFailed: 'Не вдалося завантажити категорії.',
    empty: 'На цей період ще немає планів. Скопіюйте минулий місяць або додайте перший план.',
    copyPlans: 'Скопіювати плани з минулого місяця',
    copied: (count: number) => `Скопійовано ${count} ${ukrainianPlans(count)}`,
    nothingToCopy: 'Жоден попередній місяць не має планів для копіювання.',
    allCopied: 'У цьому місяці вже є всі плани для копіювання.',
    moreActions: 'Інші дії',
    noPlanYet: 'Ще без плану',
    planned: 'Заплановано',
    spent: 'Витрачено',
    left: 'Залишок',
    overBy: 'Перевищено на',
    spentOf: (spent: string, planned: string) => `${spent} з ${planned}`,
    save: 'Зберегти',
    cancel: 'Скасувати',
    category: 'Категорія',
    amount: 'Сума',
    currency: 'Валюта',
    progress: (title: string) => `${title}: витрачено від плану`,
    categoryBlank: 'Введіть категорію.',
    categoryTooLong: (max: number) => `Не більше ${max} символів.`,
    categoryReserved: 'Назву «-» зарезервовано для записів без категорії.',
    errorPrefix: CORE_MESSAGES.uk.errorPrefix,
  },
});
