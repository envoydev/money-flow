import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { aPaidFrom, aRecord, anExtraction, writeExtraction } from '../../test/extraction.ts';
import { loggedError } from '../http/logged-error.ts';
import { ExtractionError, readExtraction, toMinor } from './extraction.ts';

const dirs: string[] = [];

async function dirFor(...args: Parameters<typeof writeExtraction>): Promise<string> {
  const dir = await writeExtraction(...args);
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function readError(dir: string): Promise<ExtractionError> {
  const error: unknown = await readExtraction(dir).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ExtractionError);
  return error as ExtractionError;
}

describe('toMinor', () => {
  it.each([
    ['12.5', 2, 1250],
    ['-3', 2, -300],
    ['0.05', 2, 5],
    ['7', 0, 7],
    ['-0.5', 2, -50],
  ])('turns %s at exponent %i into %i minor units', (amount, exponent, minor) => {
    expect(toMinor(amount, exponent)).toBe(minor);
  });

  it.each([
    ['1.234', 2],
    ['1.5', 0],
    ['1e3', 2],
    ['', 2],
    ['10000000000000', 2],
  ])('refuses %s at exponent %i', (amount, exponent) => {
    expect(() => toMinor(amount, exponent)).toThrow(RangeError);
  });
});

describe('readExtraction', () => {
  it('reads records, balances, flags, skipped cells, source files and total mismatches', async () => {
    const extraction = await readExtraction(await dirFor(anExtraction()));

    expect(extraction.records.map((record) => record.id)).toEqual([
      'aaaaaaaaaaaaaaa1',
      'aaaaaaaaaaaaaaa2',
      'aaaaaaaaaaaaaaa3',
    ]);
    expect(extraction.records[1]).toMatchObject({
      date: null,
      periodStart: '2026-03-16',
      periodEnd: '2026-04-15',
      amount: '-3',
      label: null,
      tags: [],
    });
    expect(extraction.balances).toHaveLength(1);
    expect(extraction.flags).toEqual([
      { recordId: 'aaaaaaaaaaaaaaa2', flag: 'a negative amount in a spend block' },
      {
        recordId: 'aaaaaaaaaaaaaaa3',
        flag: 'an amount with more decimals than its number format shows',
      },
    ]);
    expect(extraction.skipped).toEqual([
      {
        file: 'ZZ-2026/ZZ-april.xlsx',
        sheet: 'ZZ-sheet',
        range: 'H9',
        seen: 'text in an amount cell',
        question: 'not a number, so no record was made',
      },
    ]);
    expect(extraction.totals).toEqual([
      {
        file: 'ZZ-2026/ZZ-march.xlsx',
        sheet: 'ZZ-sheet',
        cell: 'B30',
        status: 'pass',
        cached: '1000',
        expected: '1000',
        difference: '0',
        leftOut: 0,
        reason: '',
      },
      {
        file: 'ZZ-2026/ZZ-april.xlsx',
        sheet: 'ZZ-sheet',
        cell: 'D20',
        status: 'fail',
        cached: '1000',
        expected: '1005',
        difference: '-5',
        leftOut: 0,
        reason: '',
      },
      {
        file: 'ZZ-2026/ZZ-april.xlsx',
        sheet: 'ZZ-sheet',
        cell: 'E20',
        status: 'unverifiable',
        cached: null,
        expected: null,
        difference: null,
        leftOut: 0,
        reason: 'ZZ-reason',
      },
    ]);
    expect(extraction.files).toEqual([
      { path: 'ZZ-2026/ZZ-march.xlsx', sha256: 'a'.repeat(64), layoutGroup: 'L05' },
      { path: 'ZZ-2026/ZZ-april.xlsx', sha256: 'b'.repeat(64), layoutGroup: 'L05' },
    ]);
    expect(extraction.mismatches).toEqual([
      { file: 'ZZ-2026/ZZ-april.xlsx', failing: ['ZZ-sheet!D20'] },
    ]);
  });

  it.each([
    ['records.jsonl'],
    ['balances.jsonl'],
    ['unknowns.jsonl'],
    ['layouts.json'],
    ['inventory/manifest.json'],
  ])('refuses an extraction with no %s', async (name) => {
    const error = await readError(await dirFor(anExtraction(), [name]));

    expect(error.message).toContain(name);
  });

  it('makes one cell of two skipped rows on one range, with both questions', async () => {
    const fixture = anExtraction();
    fixture.unknowns.push({
      source: { file: 'ZZ-2026/ZZ-april.xlsx', sheet: 'ZZ-sheet', range: 'H9' },
      seen: 'ZZ-second-seen',
      unclear: 'ZZ-second-question',
    });

    const extraction = await readExtraction(await dirFor(fixture));

    expect(extraction.skipped).toEqual([
      {
        file: 'ZZ-2026/ZZ-april.xlsx',
        sheet: 'ZZ-sheet',
        range: 'H9',
        seen: 'text in an amount cell; ZZ-second-seen',
        question: 'not a number, so no record was made; ZZ-second-question',
      },
    ]);
  });

  it('tells to run reconcile again when reconciliation.json has no totals', async () => {
    const fixture = anExtraction();
    for (const file of fixture.reconciliation) delete (file as { totals?: unknown }).totals;

    const error = await readError(await dirFor(fixture));

    expect(error.message).toContain('run -m tools.sheets.reconcile again');
  });

  it('tells to run reconcile first when reconciliation.json is missing', async () => {
    const error = await readError(await dirFor(anExtraction(), ['reconciliation.json']));

    expect(error.message).toContain('run -m tools.sheets.reconcile first');
  });

  it('logs a line that is not JSON by its file, without the text around the mistake', async () => {
    const dir = await dirFor(anExtraction());
    await writeFile(join(dir, 'records.jsonl'), '{"label": ZZ-private}', 'utf8');

    const error = await readError(dir);

    expect(error.message).toMatch(/^records\.jsonl.*: not valid JSON$/);
    expect(JSON.stringify(loggedError(error))).not.toContain('ZZ-');
  });

  it('refuses an extraction whose records.jsonl has no rows', async () => {
    const dir = await dirFor(anExtraction());
    await writeFile(join(dir, 'records.jsonl'), '', 'utf8');

    const error = await readError(dir);

    expect(error.message).toContain('records.jsonl has no rows');
  });

  it.each([
    ['a non-numeric amount', { amount: 'ZZ-twelve' }, 'amount'],
    ['an amount in exponent form', { amount: '1e3' }, 'amount'],
    ['an impossible day', { date: '2026-02-30' }, 'date'],
    ['a period with no start', { period_start: 'ZZ-soon' }, 'period_start'],
    ['an unknown direction', { direction: 'ZZ-gift' }, 'direction'],
    ['a lower-case currency', { currency: 'uah' }, 'currency'],
  ])('names the record id and field, never the value, for %s', async (_case, change, field) => {
    const extraction = anExtraction();
    extraction.records[0] = aRecord(change);

    const error = await readError(await dirFor(extraction));

    expect(error.message).toContain('aaaaaaaaaaaaaaa1');
    expect(error.message).toContain(field);
    expect(error.message).not.toContain('ZZ-');
    expect(error.message).not.toContain('uah');
  });

  it('reads an item number, and item 0 for a source with none', async () => {
    const extraction = anExtraction();
    extraction.records[0] = aRecord({
      source: { file: 'ZZ-2026/ZZ-march.xlsx', sheet: 'ZZ-sheet', range: 'B2:D2', item: 2 },
    });

    const read = await readExtraction(await dirFor(extraction));

    expect(read.records.map((record) => record.source.item)).toEqual([2, 0, 0]);
  });

  it.each([
    ['a negative item', -1],
    ['a fractional item', 1.5],
    ['an item in text', '1'],
  ])('refuses %s and names the record id', async (_case, item) => {
    const extraction = anExtraction();
    extraction.records[0] = aRecord({
      source: { file: 'ZZ-2026/ZZ-march.xlsx', sheet: 'ZZ-sheet', range: 'B2:D2', item },
    });

    const error = await readError(await dirFor(extraction));

    expect(error.message).toContain('aaaaaaaaaaaaaaa1');
    expect(error.message).toContain('item');
  });

  it('refuses an unknown that points at no record', async () => {
    const extraction = anExtraction();
    extraction.unknowns[0] = { ...extraction.unknowns[0]!, record_id: 'ffffffffffffffff' };

    const error = await readError(await dirFor(extraction));

    expect(error.message).toContain('ffffffffffffffff');
  });

  it('refuses a source file that is in no layout group', async () => {
    const extraction = anExtraction();
    extraction.groups = [{ id: 'L05', files: ['ZZ-2026/ZZ-march.xlsx'] }];

    const error = await readError(await dirFor(extraction));

    expect(error.message).toContain('layout group');
    expect(error.message).not.toContain('ZZ-');
  });

  it('refuses a source file the inventory manifest does not list', async () => {
    const extraction = anExtraction();
    extraction.manifest = extraction.manifest.slice(0, 1);

    const error = await readError(await dirFor(extraction));

    expect(error.message).toContain('manifest');
    expect(error.message).not.toContain('ZZ-');
  });
});

describe('the accounts that paid the spends', () => {
  const ID = 'aaaaaaaaaaaaaaa1';
  const OTHER = 'aaaaaaaaaaaaaaa2';

  function withAccounts() {
    const fixture = anExtraction();
    const paidFrom = aPaidFrom(fixture.records, {
      [ID]: ['zz-card-980', 'bank'],
      [OTHER]: [null, null],
    });
    const balance = { currency: 'UAH', amountMinor: -1250, asOf: '2026-03-20' };
    paidFrom.accounts = paidFrom.accounts.map((account) =>
      account['key'] === 'zz-card-980' ? { ...account, balance } : account,
    );
    paidFrom.bankRows = [{ bankRef: 'zz-ref', account: 'cash', basis: 'chosen' }];
    return { ...fixture, paidFrom };
  }

  it('are read from their file, a spend with no account too', async () => {
    const { paidFrom } = await readExtraction(await dirFor(withAccounts()));

    expect(paidFrom).toEqual({
      accounts: [
        {
          key: 'zz-card-980',
          name: 'ZZ-Card',
          kind: 'bank_account',
          closed: false,
          balance: { currency: 'UAH', amountMinor: -1250, asOf: '2026-03-20' },
        },
        { key: 'cash', name: 'ZZ-Wallet', kind: 'wallet', closed: false, balance: null },
      ],
      spends: [
        { recordId: ID, account: 'zz-card-980', basis: 'bank' },
        { recordId: OTHER, account: null, basis: null },
      ],
      bankRows: [{ bankRef: 'zz-ref', account: 'cash', basis: 'chosen' }],
    });
  });

  it('are nothing when the bank comparison never wrote the file', async () => {
    expect((await readExtraction(await dirFor(anExtraction()))).paidFrom).toBeNull();
  });

  it.each([
    ['another amount', { amount: '12.50' }],
    ['another day', { day: '2026-03-21' }],
    ['another note', { note: 'ZZ-other' }],
  ])('refuse %s than the record has, by its id and with no note', async (_, change) => {
    const fixture = withAccounts();
    Object.assign(fixture.paidFrom.records[0]!, change);

    expect((await readError(await dirFor(fixture))).message).toBe(
      `paid-from.json ${ID}: not a spend of records.jsonl as it is now - run tools.bank.compare again`,
    );
  });

  it('refuse a file that does not say what is on an account', async () => {
    const fixture = withAccounts();
    fixture.paidFrom.accounts[1] = { ...fixture.paidFrom.accounts[1], balance: undefined };

    expect((await readError(await dirFor(fixture))).message).toBe(
      'paid-from.json account 2: no balance - run tools.bank.compare again',
    );
  });

  it.each([
    ['an amount that is a text', { amountMinor: '1250' }, 'bad amountMinor'],
    ['an amount with a fraction', { amountMinor: 12.5 }, 'bad amountMinor'],
    ['an amount that is too large', { amountMinor: 1e15 }, 'bad amountMinor'],
    ['a day that is not in the calendar', { asOf: '2026-02-30' }, 'bad asOf'],
    ['a currency that is no code', { currency: 'uah' }, 'bad currency'],
  ])('refuse %s in a balance, and show no sum', async (_, change, message) => {
    const fixture = withAccounts();
    Object.assign(fixture.paidFrom.accounts[0]!['balance'] as object, change);

    expect((await readError(await dirFor(fixture))).message).toBe(
      `paid-from.json account 1 balance: ${message}`,
    );
  });

  it('refuse a record that is not in the extraction', async () => {
    const fixture = withAccounts();
    fixture.paidFrom.records[0]!['id'] = 'zz-unknown';

    expect((await readError(await dirFor(fixture))).message).toContain(
      'paid-from.json zz-unknown:',
    );
  });

  it('refuse a spend that has no entry, and one that has two', async () => {
    const missing = withAccounts();
    const [first] = missing.paidFrom.records.splice(0, 1);
    expect((await readError(await dirFor(missing))).message).toBe(
      `paid-from.json: no entry for ${ID} - run tools.bank.compare again`,
    );

    const twice = withAccounts();
    twice.paidFrom.records.push(first!);
    expect((await readError(await dirFor(twice))).message).toContain(`paid-from.json ${ID}:`);
  });

  it.each([
    ['a missing field', { basis: undefined }, 'bad basis'],
    ['an unknown basis', { basis: 'zz' }, 'bad basis'],
    ['an account that the file does not list', { account: 'zz-none' }, 'bad account'],
    ['an account with no basis', { basis: null }, 'bad basis'],
  ])('refuse %s', async (_, change, message) => {
    const fixture = withAccounts();
    Object.assign(fixture.paidFrom.records[0]!, change);

    expect((await readError(await dirFor(fixture))).message).toBe(
      `paid-from.json ${ID}: ${message}`,
    );
  });
});
