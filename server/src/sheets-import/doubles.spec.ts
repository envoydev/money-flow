import { describe, expect, it } from 'vitest';
import {
  type BankRecord,
  type CellRecord,
  findBankDoubles,
  findDoubles,
  type UnreadCell,
} from './doubles.ts';
import { freshRecords, type SheetRecord } from './marks.ts';

const PLACE = { file: 'ZZ-march.xlsx', sheet: 'ZZ-sheet' };
const NOT_A_NUMBER = 'text in an amount cell';

function unread(range: string, overrides: Partial<UnreadCell> = {}): UnreadCell {
  return { ...PLACE, range, seen: NOT_A_NUMBER, ...overrides };
}

function added(range: string, overrides: Partial<CellRecord> = {}): CellRecord {
  return { ...unread(range), recordId: 7, amountMinor: 4500, currency: 'UAH', ...overrides };
}

function record(range: string, overrides: Partial<SheetRecord> = {}): SheetRecord {
  return {
    ...PLACE,
    extractId: `at-${range}`,
    range,
    day: '2026-03-20',
    periodStart: '2026-03-16',
    periodEnd: '2026-04-15',
    amountMinor: 100,
    currency: 'UAH',
    text: 'ZZ-coffee',
    direction: 'spend',
    ...overrides,
  };
}

/** The doubles of one added record while its cell is still unread, so only the address can tell. */
function byAddress(cell: string, range: string) {
  const cells = [unread(cell)];
  return findDoubles([added(cell)], cells, cells, [record(range)]);
}

describe('findDoubles', () => {
  it('finds a new sheet record whose range holds the cell', () => {
    expect(byAddress('C5', 'B5:D5')).toEqual([{ recordId: 7, range: 'B5:D5' }]);
  });

  it.each([
    ['the same cell', 'C5', 'C5'],
    ['the same range', 'B5:D5', 'B5:D5'],
    ['a part of the range', 'A5:B5', 'B5:D5'],
    ['a range past column Z', 'AA5', 'Z5:AB5'],
  ])('finds a new sheet record at %s', (_case, cell, range) => {
    expect(byAddress(cell, range)).toEqual([{ recordId: 7, range }]);
  });

  it.each([
    ['beside the cell', 'A5', 'B5:D5'],
    ['on another row', 'C5', 'B6:D6'],
    ['past column Z', 'Z1', 'AA1:AB1'],
    ['with no address', 'C5', 'ZZ-none'],
  ])('finds nothing in a new sheet record %s', (_case, cell, range) => {
    expect(byAddress(cell, range)).toEqual([]);
  });

  it('does not take a neighbour that a new row pushed onto the cell', () => {
    const before = [record('B4:D4')];
    const after = [record('B4:D4', { text: 'ZZ-new' }), record('B5:D5')];
    const cells = [unread('C5')];
    const found = findDoubles([added('C5')], cells, cells, freshRecords(before, after));
    expect(found).toEqual([]);
  });

  it('finds the cell by its amount when it was read one row lower', () => {
    const lower = record('B6:D6', { amountMinor: 4500 });
    expect(findDoubles([added('C5')], [unread('C5')], [], [lower])).toEqual([
      { recordId: 7, range: 'B6:D6' },
    ]);
  });

  it('finds it also when another unread cell of its kind stands at its old address', () => {
    const before = [unread('C4'), unread('C5')];
    const now = [unread('C5')];
    const lower = record('B6:D6', { amountMinor: 4500 });
    expect(findDoubles([added('C5')], before, now, [lower])).toEqual([
      { recordId: 7, range: 'B6:D6' },
    ]);
  });

  it('leaves an equal amount alone while every cell of that kind is still unread', () => {
    const cells = [unread('C5')];
    const other = record('B9:D9', { amountMinor: 4500 });
    expect(findDoubles([added('C5')], cells, cells, [other])).toEqual([]);
  });

  it.each([
    ['amount', { amountMinor: 4501 }],
    ['currency', { amountMinor: 4500, currency: 'USD' }],
    ['sheet', { amountMinor: 4500, sheet: 'ZZ-next' }],
    ['workbook', { amountMinor: 4500, file: 'ZZ-april.xlsx' }],
  ])('leaves a record with another %s alone', (_what, overrides) => {
    const other = record('B9:D9', overrides);
    expect(findDoubles([added('C5')], [unread('C5')], [], [other])).toEqual([]);
  });

  it('does not match an address on another sheet', () => {
    const elsewhere = record('B5:D5', { sheet: 'ZZ-next' });
    expect(findDoubles([added('C5')], [unread('C5')], [], [elsewhere])).toEqual([]);
  });

  it('names an added record once, by the address that meets its cell', () => {
    const fresh = [record('B9:D9', { amountMinor: 4500 }), record('B5:D5')];
    expect(findDoubles([added('C5')], [unread('C5')], [], fresh)).toEqual([
      { recordId: 7, range: 'B5:D5' },
    ]);
  });

  it('finds nothing when the user added no record', () => {
    expect(findDoubles([], [unread('C5')], [], [record('B5:D5')])).toEqual([]);
  });
});

describe('findBankDoubles', () => {
  function fromBank(overrides: Partial<BankRecord> = {}): BankRecord {
    return {
      recordId: 9,
      day: '2026-03-20',
      amountMinor: 10_040,
      currency: 'UAH',
      direction: 'spend',
      ...overrides,
    };
  }

  function sheetRow(overrides: Partial<SheetRecord> = {}): SheetRecord {
    return record('B5:D5', { amountMinor: 10_000, ...overrides });
  }

  it.each([
    ['the same day', '2026-03-20'],
    ['the day before', '2026-03-19'],
    ['two days before', '2026-03-18'],
  ])('finds a new sheet record of %s with a rounded amount', (_case, day) => {
    expect(findBankDoubles([fromBank()], [sheetRow({ day })])).toEqual([
      { recordId: 9, range: 'B5:D5' },
    ]);
  });

  it.each<[string, Partial<SheetRecord>]>([
    ['three days before', { day: '2026-03-17' }],
    ['the day after', { day: '2026-03-21' }],
    ['more than 1.00 away', { amountMinor: 9_939 }],
    ['in another currency', { currency: 'USD' }],
    ['of the other direction', { direction: 'income' }],
  ])('finds nothing in a new sheet record %s', (_case, overrides) => {
    expect(findBankDoubles([fromBank()], [sheetRow(overrides)])).toEqual([]);
  });

  it('finds a new sheet income with no day whose period holds the day of the bank', () => {
    const income = sheetRow({ direction: 'income', day: null });
    expect(findBankDoubles([fromBank({ direction: 'income' })], [income])).toEqual([
      { recordId: 9, range: 'B5:D5' },
    ]);
    expect(
      findBankDoubles([fromBank({ direction: 'income', day: '2026-04-16' })], [income]),
    ).toEqual([]);
  });

  it('does not take a sheet record that was there before the import', () => {
    const rows = [sheetRow()];
    expect(findBankDoubles([fromBank()], freshRecords(rows, rows))).toEqual([]);
  });
});
