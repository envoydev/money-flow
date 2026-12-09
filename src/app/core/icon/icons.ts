import {
  faBars,
  faCalendarDays,
  faChartColumn,
  faChartPie,
  faClockRotateLeft,
  faGear,
  faListCheck,
  faPlus,
  faRightFromBracket,
  faTags,
  faChevronLeft,
  faChevronRight,
  faBuilding,
  faCalendarCheck,
  faCartShopping,
  faCircleQuestion,
  faFileInvoice,
  faMoneyBillWave,
  faMoon,
  faPiggyBank,
  faRepeat,
  faRotate,
  faSun,
  faTag,
  faUser,
  faVault,
  faWallet,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';

const SHEET_ICONS: Readonly<Record<string, IconDefinition>> = {
  income: faMoneyBillWave,
  carry_over: faRotate,
  mandatory: faFileInvoice,
  planned: faCalendarCheck,
  subscriptions: faRepeat,
  daily: faCartShopping,
  personal: faUser,
  apartment: faBuilding,
  cash_ledger: faWallet,
};

/** The icon of a category's kind, as the server's blockKind sorts them. */
export function categoryIcon(name: string | null): IconDefinition {
  if (name === null) return faCircleQuestion;
  const sheet = SHEET_ICONS[name];
  if (sheet) return sheet;
  if (name === 'pot' || name.startsWith('pot:')) return faPiggyBank;
  if (name.startsWith('savings:')) return faVault;
  return faTag;
}

export const darkModeIcon = faMoon;
export const lightModeIcon = faSun;
export const previousIcon = faChevronLeft;
export const nextIcon = faChevronRight;

export const NAV_ICONS = {
  period: faCalendarDays,
  income: faMoneyBillWave,
  expected: faCalendarCheck,
  history: faClockRotateLeft,
  add: faPlus,
  budget: faChartPie,
  categories: faTags,
  check: faListCheck,
  year: faChartColumn,
  storages: faVault,
  settings: faGear,
} as const satisfies Readonly<Record<string, IconDefinition>>;
export const brandIcon = faWallet;
export const menuIcon = faBars;
export const logOutIcon = faRightFromBracket;
