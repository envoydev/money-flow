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
}

export const API_ERROR_CODES = [
  'validation_failed',
  'invalid_credentials',
  'unauthenticated',
  'csrf_failed',
  'not_found',
  'payload_too_large',
  'unsupported_media_type',
  'rate_limited',
  'internal',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];
