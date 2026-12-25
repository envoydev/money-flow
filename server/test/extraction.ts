import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface FixtureSource {
  file: string;
  sheet: string;
  range: string;
  item?: unknown;
}

export interface FixtureRecord {
  id: string;
  date: string | null;
  period_start: string;
  period_end: string;
  amount: string;
  currency: string;
  direction: string;
  label: string | null;
  category: string;
  tags: string[];
  source: FixtureSource;
}

export interface FixtureBalance {
  id: string;
  period_start: string;
  period_end: string;
  amount: string;
  currency: string;
  kind: string;
  label: string | null;
  source: { file: string; sheet: string; range: string };
}

export interface FixtureUnknown {
  source: { file: string; sheet: string; range: string };
  seen: string;
  unclear: string;
  record_id?: string;
}

export interface FixtureTotal {
  sheet: string;
  cell: string;
  status: string;
  cached: string | null;
  expected: string | null;
  difference: string | null;
  left_out: number;
  reason: string;
}

export interface FixturePaidFrom {
  accounts: Record<string, unknown>[];
  records: Record<string, unknown>[];
  bankRows: Record<string, unknown>[];
}

export interface FixtureExtraction {
  records: FixtureRecord[];
  balances: FixtureBalance[];
  unknowns: FixtureUnknown[];
  groups: { id: string; files: string[] }[];
  manifest: { file: string; sha256: string }[];
  reconciliation: { file: string; status: string; failing: string[]; totals: FixtureTotal[] }[];
  paidFrom?: FixturePaidFrom;
}

const FILE_A = 'ZZ-2026/ZZ-march.xlsx';
const FILE_B = 'ZZ-2026/ZZ-april.xlsx';
const PERIOD = { period_start: '2026-03-16', period_end: '2026-04-15' };

export function aRecord(overrides: Partial<FixtureRecord> = {}): FixtureRecord {
  return {
    id: 'aaaaaaaaaaaaaaa1',
    date: '2026-03-20',
    ...PERIOD,
    amount: '12.5',
    currency: 'UAH',
    direction: 'spend',
    label: 'ZZ-coffee',
    category: 'ZZ-food',
    tags: ['ZZ-daily'],
    source: { file: FILE_A, sheet: 'ZZ-sheet', range: 'B2:D2' },
    ...overrides,
  };
}

export function aTotal(overrides: Partial<FixtureTotal> = {}): FixtureTotal {
  return {
    sheet: 'ZZ-sheet',
    cell: 'B30',
    status: 'pass',
    cached: '1000',
    expected: '1000',
    difference: '0',
    left_out: 0,
    reason: '',
    ...overrides,
  };
}

export function anExtraction(): FixtureExtraction {
  return {
    records: [
      aRecord(),
      aRecord({
        id: 'aaaaaaaaaaaaaaa2',
        date: null,
        amount: '-3',
        label: null,
        tags: [],
        source: { file: FILE_A, sheet: 'ZZ-sheet', range: 'B3:D3' },
      }),
      aRecord({
        id: 'aaaaaaaaaaaaaaa3',
        date: '2026-04-02',
        amount: '1000',
        direction: 'income',
        category: 'ZZ-salary',
        tags: ['ZZ-daily', 'ZZ-work'],
        source: { file: FILE_B, sheet: 'ZZ-sheet', range: 'B2:D2' },
      }),
    ],
    balances: [
      {
        id: 'bbbbbbbbbbbbbbb1',
        ...PERIOD,
        amount: '0.05',
        currency: 'USD',
        kind: 'pot',
        label: 'ZZ-pot',
        source: { file: FILE_A, sheet: 'ZZ-sheet', range: 'F2:G2' },
      },
    ],
    unknowns: [
      {
        source: { file: FILE_A, sheet: 'ZZ-sheet', range: 'B3:D3' },
        seen: 'a negative amount in a spend block',
        unclear: 'refund, correction or other reading',
        record_id: 'aaaaaaaaaaaaaaa2',
      },
      {
        source: { file: FILE_B, sheet: 'ZZ-sheet', range: 'B2:D2' },
        seen: 'an amount with more decimals than its number format shows',
        unclear: 'which value was meant',
        record_id: 'aaaaaaaaaaaaaaa3',
      },
      {
        source: { file: FILE_B, sheet: 'ZZ-sheet', range: 'H9' },
        seen: 'text in an amount cell',
        unclear: 'not a number, so no record was made',
      },
    ],
    groups: [{ id: 'L05', files: [FILE_A, FILE_B] }],
    manifest: [
      { file: FILE_A, sha256: 'a'.repeat(64) },
      { file: FILE_B, sha256: 'b'.repeat(64) },
    ],
    reconciliation: [
      {
        file: FILE_A,
        status: 'pass',
        failing: [],
        totals: [aTotal({ cell: 'B30' })],
      },
      {
        file: FILE_B,
        status: 'fail',
        failing: ['ZZ-sheet!D20'],
        totals: [
          aTotal({ cell: 'D20', status: 'fail', expected: '1005', difference: '-5' }),
          aTotal({
            cell: 'E20',
            status: 'unverifiable',
            cached: null,
            expected: null,
            difference: null,
            reason: 'ZZ-reason',
          }),
        ],
      },
    ],
  };
}

export const CARD = {
  key: 'zz-card-980',
  name: 'ZZ-Card',
  kind: 'bank_account',
  closed: false,
  balance: null,
};
export const CASH = {
  key: 'cash',
  name: 'ZZ-Wallet',
  kind: 'wallet',
  closed: false,
  balance: null,
};

/** What `tools.bank.compare` says about each spend: cash, unless `paidBy` names an account or nothing. */
export function aPaidFrom(
  records: readonly FixtureRecord[],
  paidBy: Record<string, readonly [account: string | null, basis: string | null]> = {},
): FixturePaidFrom {
  return {
    accounts: [CARD, CASH],
    records: records
      .filter((record) => record.direction === 'spend')
      .map(({ id, date, amount, label }) => {
        const [account, basis] = paidBy[id] ?? [CASH.key, 'guess'];
        return { id, day: date, amount, note: label, account, basis };
      }),
    bankRows: [],
  };
}

function jsonLines(items: readonly unknown[]): string {
  return items.map((item) => `${JSON.stringify(item)}\n`).join('');
}

export async function writeExtraction(
  extraction: FixtureExtraction,
  omit: readonly string[] = [],
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sheets-import-'));
  await mkdir(join(dir, 'inventory'));
  const files: Record<string, string> = {
    'records.jsonl': jsonLines(extraction.records),
    'balances.jsonl': jsonLines(extraction.balances),
    'unknowns.jsonl': jsonLines(extraction.unknowns),
    'layouts.json': JSON.stringify({ groups: extraction.groups, versions: [] }),
    'inventory/manifest.json': JSON.stringify({ files: extraction.manifest }),
    'reconciliation.json': JSON.stringify({ files: extraction.reconciliation }),
  };
  if (extraction.paidFrom) files['paid-from.json'] = JSON.stringify(extraction.paidFrom);
  for (const [name, text] of Object.entries(files)) {
    if (!omit.includes(name)) await writeFile(join(dir, name), text, 'utf8');
  }
  return dir;
}
