import {
  faBaby,
  faBolt,
  faBus,
  faCar,
  faDumbbell,
  faFilm,
  faGamepad,
  faGasPump,
  faGift,
  faGraduationCap,
  faHeartPulse,
  faMobileScreen,
  faMugHot,
  faPaw,
  faPills,
  faPlane,
  faShirt,
  faUtensils,
  faBars,
  faCheck,
  faCircleExclamation,
  faClock,
  faEllipsisVertical,
  faTriangleExclamation,
  faChartColumn,
  faChartPie,
  faCreditCard,
  faGear,
  faHouse,
  faPlus,
  faPen,
  faRightFromBracket,
  faRightLeft,
  faArrowLeft,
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
  faMagnifyingGlass,
  faRepeat,
  faRotate,
  faSliders,
  faSun,
  faTag,
  faUser,
  faVault,
  faWallet,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import type { CategoryKindOrNone } from '../api/api-types';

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

/** The icons a user can pick for a category; the server stores the key. */
export const CATEGORY_ICONS = {
  'cart-shopping': faCartShopping,
  utensils: faUtensils,
  'mug-hot': faMugHot,
  house: faHouse,
  bolt: faBolt,
  car: faCar,
  bus: faBus,
  'gas-pump': faGasPump,
  plane: faPlane,
  shirt: faShirt,
  'heart-pulse': faHeartPulse,
  pills: faPills,
  paw: faPaw,
  baby: faBaby,
  'graduation-cap': faGraduationCap,
  gamepad: faGamepad,
  film: faFilm,
  gift: faGift,
  'mobile-screen': faMobileScreen,
  dumbbell: faDumbbell,
} as const satisfies Record<string, IconDefinition>;

export type CategoryIconKey = keyof typeof CATEGORY_ICONS;

export function isCategoryIcon(key: string): key is CategoryIconKey {
  return Object.hasOwn(CATEGORY_ICONS, key);
}

/** The icon of a category: its own for a sheet category, else the picked one, else the one of its kind. */
export function categoryIcon(
  name: string | null,
  kind: CategoryKindOrNone | null,
  picked?: string | null,
): IconDefinition {
  if (name === null) return faCircleQuestion;
  const sheet = Object.hasOwn(SHEET_ICONS, name) ? SHEET_ICONS[name] : undefined;
  if (sheet) return sheet;
  if (picked && isCategoryIcon(picked)) return CATEGORY_ICONS[picked];
  if (kind === 'pot') return faPiggyBank;
  return kind === 'savings' ? faVault : faTag;
}

export const darkModeIcon = faMoon;
export const lightModeIcon = faSun;
export const backIcon = faArrowLeft;
export const previousIcon = faChevronLeft;
export const nextIcon = faChevronRight;

export const plusIcon = faPlus;
export const editIcon = faPen;
export const moreIcon = faEllipsisVertical;
export const overBudgetIcon = faTriangleExclamation;
export const paidIcon = faCheck;
export const toPayIcon = faClock;
export const overdueIcon = faCircleExclamation;
export const setAsideIcon = faPiggyBank;
export const searchIcon = faMagnifyingGlass;
export const filtersIcon = faSliders;

export const NAV_ICONS = {
  home: faHouse,
  transactions: faRightLeft,
  budget: faChartPie,
  bills: faFileInvoice,
  accounts: faCreditCard,
  savings: faPiggyBank,
  reports: faChartColumn,
  settings: faGear,
} as const satisfies Readonly<Record<string, IconDefinition>>;
export const brandIcon = faWallet;
export const menuIcon = faBars;
export const logOutIcon = faRightFromBracket;
