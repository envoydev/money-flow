import { Currency, MoneyRecord, Storage, Total, User } from '../app/core/api/api-types';

export function aUser(overrides: Partial<User> = {}): User {
  return { id: 1, username: 'sam', name: 'Sam', ...overrides };
}

export function aRecord(overrides: Partial<MoneyRecord> = {}): MoneyRecord {
  return {
    id: 1,
    occurredOn: '2026-12-01',
    periodStart: '2026-12-01',
    periodEnd: '2026-12-01',
    amountMinor: 1250,
    currency: 'USD',
    direction: 'spend',
    label: null,
    storageId: null,
    moveId: null,
    createdAt: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

export function aStorage(overrides: Partial<Storage> = {}): Storage {
  return { id: 1, name: 'Bank', kind: 'bank_account', archived: false, balances: [], ...overrides };
}

export function aTotal(overrides: Partial<Total> = {}): Total {
  return { currency: 'UAH', incomeMinor: 0, spendMinor: 0, ...overrides };
}

export const CURRENCIES: Currency[] = [
  { code: 'EUR', exponent: 2 },
  { code: 'UAH', exponent: 2 },
  { code: 'USD', exponent: 2 },
  { code: 'JPY', exponent: 0 },
];
