import {
  PeriodCategory,
  Category,
  CategoryKind,
  Currency,
  Label,
  MoneyRecord,
  PeriodSummary,
  Storage,
  StorageBalance,
  Total,
  UnsettledCell,
  User,
} from '../app/core/api/api-types';
import type { SavingsLine } from '../app/core/api/savings-api';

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
    note: null,
    storageId: null,
    storageGuessed: false,
    moveId: null,
    saving: null,
    unsettledCellId: null,
    fromSheet: false,
    category: null,
    categoryKind: null,
    labels: [],
    counted: true,
    cameBack: false,
    createdAt: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

export function aCategory(
  name: string,
  kind: CategoryKind = 'custom',
  icon: string | null = null,
  nameUk: string | null = null,
): Category {
  return { name, kind, icon, nameUk };
}

export function aLabel(name: string, nameUk: string | null = null): Label {
  return { name, nameUk };
}

export function aBalance(overrides: Partial<StorageBalance> = {}): StorageBalance {
  return { currency: 'UAH', amountMinor: 0, asOf: null, fromBank: false, ...overrides };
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

export function aPeriod(overrides: Partial<PeriodSummary> = {}): PeriodSummary {
  return { start: '2026-11-16', end: '2026-12-15', records: 1, ...overrides };
}

export function aPeriodCategory(overrides: Partial<PeriodCategory> = {}): PeriodCategory {
  return { name: 'daily', kind: 'sheet', records: 1, totals: [], ...overrides };
}

export function aCell(overrides: Partial<UnsettledCell> = {}): UnsettledCell {
  return {
    id: 1,
    file: 'ZZ-november.xlsx',
    sheet: 'ZZ-sheet',
    cell: 'B7',
    seen: 'ZZ-seen',
    question: 'ZZ-question',
    periodStart: '2026-11-16',
    periodEnd: '2026-12-15',
    status: 'open',
    recordId: null,
    ...overrides,
  };
}

export function aSavingsLine(overrides: Partial<SavingsLine> = {}): SavingsLine {
  return {
    category: 'savings:ZZ',
    kind: 'savings',
    currency: 'UAH',
    savedMinor: 5000,
    depositsMinor: 0,
    withdrawalsMinor: 0,
    goal: null,
    ...overrides,
  };
}
