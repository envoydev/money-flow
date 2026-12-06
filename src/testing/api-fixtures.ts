import { Currency, MoneyRecord, User } from '../app/core/api/api-types';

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
    createdAt: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

export const CURRENCIES: Currency[] = [
  { code: 'EUR', exponent: 2 },
  { code: 'UAH', exponent: 2 },
  { code: 'USD', exponent: 2 },
  { code: 'JPY', exponent: 0 },
];
