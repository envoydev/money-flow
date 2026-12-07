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
  label: string | null;
  storageId: number | null;
  moveId: number | null;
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
  label?: string;
  storageId?: number;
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

export interface Storage {
  id: number;
  name: string;
  kind: StorageKind;
  archived: boolean;
  balances: Balance[];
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
