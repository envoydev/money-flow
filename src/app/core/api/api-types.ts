export interface User {
  id: number;
  username: string;
  name: string;
}

export type Direction = 'income' | 'spend' | 'transfer' | 'carry_over' | 'planned';

export interface MoneyRecord {
  id: number;
  occurredOn: string | null;
  periodStart: string;
  periodEnd: string;
  amountMinor: number;
  currency: string;
  direction: Direction;
  note: string | null;
  storageId: number | null;
  /** The import named this account and no payment proves it. */
  storageGuessed: boolean;
  moveId: number | null;
  /** The name of the saving that paid this spend; its balance goes down with it. */
  saving: string | null;
  unsettledCellId: number | null;
  /** Its amount, day and note change only in the workbook. */
  fromSheet: boolean;
  category: string | null;
  /** Null for a record with no category. */
  categoryKind: CategoryKind | null;
  labels: string[];
  /** Whether the record enters the totals. */
  counted: boolean;
  /** Money that went out and came back, or the other way round; such a record never counts. */
  cameBack: boolean;
  createdAt: string;
}

export interface Currency {
  code: string;
  exponent: number;
}

export interface RecordPage {
  items: MoneyRecord[];
  nextCursor: string | null;
}

export interface CurrencyList {
  items: Currency[];
}

export interface NewRecord {
  occurredOn: string;
  amountMinor: number;
  currency: string;
  direction: Direction;
  note?: string;
  storageId?: number;
  saving?: string;
  category?: string | null;
  labels?: string[];
  unsettledCellId?: number;
  counted?: boolean;
  cameBack?: boolean;
}

export interface Classification {
  category: string | null;
  labels: string[];
  counted?: boolean;
  cameBack?: boolean;
  /** What a person may correct; the server refuses them on a sheet record or a side of a move. */
  occurredOn?: string;
  amountMinor?: number;
  note?: string | null;
  storageId?: number | null;
  saving?: string | null;
}

export const STORAGE_KINDS = [
  'wallet',
  'bank_account',
  'vault',
  'home_savings',
  'savings',
  'other',
] as const;

export type StorageKind = (typeof STORAGE_KINDS)[number];

export interface Balance {
  currency: string;
  amountMinor: number;
}

export interface StorageBalance extends Balance {
  /** The day of the counted amount that the balance starts from; null when it has no day. */
  asOf: string | null;
  /** The counted amount came from the bank, and the user did not type it. */
  fromBank: boolean;
}

export interface BalanceCount extends Balance {
  today: string;
}

export interface Storage {
  id: number;
  name: string;
  kind: StorageKind;
  archived: boolean;
  balances: StorageBalance[];
}

export interface StorageList {
  items: Storage[];
}

export interface NewStorage {
  name: string;
  kind: StorageKind;
  openings?: Balance[];
}

export interface MoveSide {
  storageId: number;
  amountMinor: number;
  currency: string;
}

export interface NewMove {
  occurredOn: string;
  from: MoveSide;
  to: MoveSide;
}

export interface Move {
  id: number;
  records: [MoneyRecord, MoneyRecord];
}

export interface Total {
  currency: string;
  incomeMinor: number;
  spendMinor: number;
}

export interface MonthTotals {
  month: string;
  totals: Total[];
}

export interface YearTotals {
  year: number;
  months: MonthTotals[];
  totals: Total[];
}

export const API_ERROR_CODES = [
  'validation_failed',
  'invalid_credentials',
  'unauthenticated',
  'csrf_failed',
  'not_found',
  'conflict',
  'payload_too_large',
  'unsupported_media_type',
  'rate_limited',
  'internal',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** Why the server refused a request (server/src/http/errors.ts:Reason). */
export const API_REASONS = [
  'request_invalid',
  'not_a_day',
  'cursor_invalid',
  'limit_range',
  'year_range',
  'name_blank',
  'name_too_long',
  'note_too_long',
  'category_reserved',
  'label_reserved',
  'too_many_labels',
  'storage_needs_direction',
  'storage_unknown',
  'saving_needs_spend',
  'saving_unknown',
  'move_needs_difference',
  'opening_duplicate',
  'currency_unknown',
  'storages_full',
  'storage_name_taken',
  'storage_in_use',
  'cell_settled',
  'cell_has_record',
  'sheet_record',
  'move_leg',
  'bill_not_planned',
  'category_not_savings',
  'category_missing',
  'label_missing',
  'record_missing',
  'storage_missing',
  'cell_missing',
  'current_password_wrong',
  'password_too_short',
  'email_invalid',
  'email_taken',
  'email_not_set_up',
  'link_invalid',
] as const;

export type ApiReason = (typeof API_REASONS)[number];

export interface PeriodRange {
  start: string;
  end: string;
}

export interface PeriodSummary extends PeriodRange {
  records: number;
}

export interface PeriodList {
  periods: PeriodSummary[];
  current: PeriodRange;
}

/** What a category is, as the server sends it; never read it from the name. */
export type CategoryKind = 'sheet' | 'pot' | 'savings' | 'custom';

export type CategoryKindOrNone = CategoryKind | 'none';

export interface CategoryTotal {
  currency: string;
  income: number;
  spend: number;
  transfer: number;
  carryOver: number;
  planned: number;
}

export interface PeriodCategory {
  name: string | null;
  kind: CategoryKindOrNone;
  records: number;
  totals: CategoryTotal[];
}

export interface PeriodBalance {
  kind: string;
  name: string | null;
  amountMinor: number;
  currency: string;
}

export interface Category {
  name: string;
  kind: CategoryKind;
  /** The icon key a user picked; null for none. */
  icon: string | null;
  /** The name the Ukrainian view shows; null for none. */
  nameUk: string | null;
}

export interface Label {
  name: string;
  nameUk: string | null;
}

export interface Names {
  categories: Category[];
  labels: Label[];
}

export interface Settings {
  periodStartDay: number;
}

export interface EmailState {
  /** The confirmed address, the only one that gets a link to set a new password. */
  email: string | null;
  waitingEmail: string | null;
  mail: { ready: boolean; missingKeys: string[] };
}

export interface SavedEmail extends EmailState {
  link: 'sent' | 'failed' | 'not_needed';
}

export interface StartDayChange extends Settings {
  recordsMoved: number;
}

export interface FailingTotal {
  sheet: string;
  cell: string;
  cached: string | null;
  expected: string | null;
  difference: string | null;
  leftOut: number;
  reason: string;
}

export interface FileCheck {
  file: string;
  totals: { pass: number; fail: number; unverifiable: number };
  failing: FailingTotal[];
  openCells: number;
  movedLate: number;
}

export interface PeriodCheck {
  files: FileCheck[];
  changedInApp: number;
}

export const CELL_STATUSES = ['open', 'recorded', 'dismissed'] as const;

export type CellStatus = (typeof CELL_STATUSES)[number];

export interface UnsettledCell {
  id: number;
  file: string;
  sheet: string;
  cell: string;
  seen: string | null;
  question: string;
  periodStart: string | null;
  periodEnd: string | null;
  status: CellStatus;
  recordId: number | null;
}

export interface UnsettledPage {
  items: UnsettledCell[];
  nextCursor: string | null;
}
