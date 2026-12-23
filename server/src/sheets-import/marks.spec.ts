import { describe, expect, it } from 'vitest';
import { freshRecords, type MarkedRecord, placeMarks, type SheetRecord } from './marks.ts';

type Values = Partial<Omit<SheetRecord, 'extractId' | 'range'>>;

const COFFEE: Values = { text: 'ZZ-coffee', amountMinor: 1250 };
const BILL: Values = { text: 'ZZ-rent', amountMinor: 50_000, direction: 'planned', day: null };
const PAID: Values = { ...BILL, direction: 'spend', day: '2026-03-21' };

/** One sheet from the top row down; a row is known by its address, as in an import. */
function sheet(...rows: Values[]): SheetRecord[] {
  return rows.map((values, index) => ({
    extractId: `row-${index + 1}`,
    file: 'ZZ-march.xlsx',
    sheet: 'ZZ-sheet',
    range: `B${index + 1}:D${index + 1}`,
    day: '2026-03-20',
    periodStart: '2026-03-16',
    periodEnd: '2026-04-15',
    amountMinor: 100,
    currency: 'UAH',
    text: 'ZZ-other',
    direction: 'spend',
    ...values,
  }));
}

/** The mark on a row, with the row number as the record's id. */
function markOn(rows: readonly SheetRecord[], row: number): MarkedRecord {
  return { ...rows[row - 1]!, recordId: row };
}

function place(before: SheetRecord[], marks: number[], after: SheetRecord[]) {
  const placed = placeMarks(
    marks.map((row) => markOn(before, row)),
    before,
    after,
  );
  return { ...placed, targets: Object.fromEntries(placed.targets) };
}

const kept = (row: number) => ({ targets: { [`row-${row}`]: `row-${row}` }, moved: 0, lost: [] });
const moved = (from: number, to: number) => ({
  targets: { [`row-${from}`]: `row-${to}` },
  moved: 1,
  lost: [],
});
const lost = (...ids: number[]) => ({ targets: {}, moved: 0, lost: ids });

describe('placeMarks', () => {
  it('moves a mark with its row when a row is added above it', () => {
    const before = sheet(COFFEE);
    expect(place(before, [1], sheet({}, COFFEE))).toEqual(moved(1, 2));
  });

  it('keeps a mark on an unchanged row, also beside an equal one', () => {
    const before = sheet(COFFEE, COFFEE);
    expect(place(before, [2], sheet(COFFEE, COFFEE))).toEqual(kept(2));
  });

  it('loses a mark when two moved rows have its values', () => {
    const before = sheet({}, COFFEE, COFFEE);
    expect(place(before, [2], sheet({}, {}, {}, COFFEE, COFFEE))).toEqual(lost(2));
  });

  it('loses both marks that moved to one row', () => {
    const before = sheet({ ...BILL }, { ...BILL });
    expect(place(before, [1, 2], sheet({}, {}, PAID))).toEqual(lost(1, 2));
  });

  it('keeps the mark of an unchanged row when an equal marked row leaves', () => {
    const before = sheet(COFFEE, COFFEE);
    expect(place(before, [1, 2], sheet(COFFEE, {}))).toEqual({ ...kept(1), lost: [2] });
  });

  it.each([
    ['amount', { amountMinor: 1251 }],
    ['currency', { currency: 'USD' }],
    ['text', { text: 'ZZ-tea' }],
    ['day', { day: '2026-03-22' }],
  ])('loses a mark when the %s of its row changed', (_what, change) => {
    const before = sheet(COFFEE);
    expect(place(before, [1], sheet({ ...COFFEE, ...change }))).toEqual(lost(1));
  });

  it('keeps the mark of a planned bill that the sheet now says is paid', () => {
    expect(place(sheet(BILL), [1], sheet(PAID))).toEqual(kept(1));
    expect(place(sheet(BILL), [1], sheet({}, PAID))).toEqual(moved(1, 2));
  });

  it('keeps the mark of a planned bill with a day that is paid on that day only', () => {
    const before = sheet({ ...BILL, day: '2026-03-21' });
    expect(place(before, [1], sheet(PAID))).toEqual(kept(1));
    expect(place(before, [1], sheet({ ...PAID, day: '2026-03-25' }))).toEqual(lost(1));
  });

  it('keeps the mark of a planned bill that got a day and is still planned', () => {
    expect(place(sheet(BILL), [1], sheet({ ...BILL, day: '2026-03-21' }))).toEqual(kept(1));
  });

  it('keeps the mark of a row that a rule turned into a transfer', () => {
    const turned: Values = { ...COFFEE, direction: 'transfer' };
    expect(place(sheet(COFFEE), [1], sheet(turned))).toEqual(kept(1));
    expect(place(sheet(COFFEE), [1], sheet({}, turned))).toEqual(moved(1, 2));
    expect(place(sheet(COFFEE, COFFEE), [1], sheet(turned, COFFEE))).toEqual(kept(1));
  });

  it('loses a mark when a paid row is in its cell and an equal bill is below', () => {
    expect(place(sheet(BILL), [1], sheet(PAID, BILL))).toEqual(lost(1));
  });

  it('never gives the mark of a bill to a paid row that was there before', () => {
    const before = sheet(PAID, BILL);
    expect(place(before, [2], sheet({}, PAID, BILL))).toEqual(moved(2, 3));
    expect(place(before, [2], sheet({}, PAID))).toEqual(lost(2));
  });

  it('does not look on another sheet', () => {
    const elsewhere = sheet({}, { ...COFFEE, sheet: 'ZZ-next' });
    expect(place(sheet(COFFEE), [1], elsewhere)).toEqual(lost(1));
  });

  it('matches Cyrillic text', () => {
    const row: Values = { text: 'ZZ-Їжа та кава' };
    expect(place(sheet(row), [1], sheet({}, row))).toEqual(moved(1, 2));
  });

  it('has nothing to place when nothing is marked', () => {
    expect(place(sheet(COFFEE), [], sheet(COFFEE))).toEqual(lost());
  });
});

describe('freshRecords', () => {
  it('names the rows that stand in the sheet more often than before', () => {
    const before = sheet(COFFEE, BILL);
    const after = sheet({}, COFFEE, PAID);
    expect(freshRecords(before, after).map((record) => record.extractId)).toEqual([
      'row-1',
      'row-3',
    ]);
  });

  it('finds none after a row only moved', () => {
    expect(freshRecords(sheet(COFFEE, {}), sheet({}, COFFEE))).toEqual([]);
  });
});
