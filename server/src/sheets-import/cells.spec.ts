import { describe, expect, it } from 'vitest';
import { placeCells, type StoredCell } from './cells.ts';
import type { UnreadCell } from './doubles.ts';

function cell(row: number, values: Partial<UnreadCell> = {}): UnreadCell {
  return { file: 'ZZ-march.xlsx', sheet: 'ZZ-sheet', range: `B${row}`, seen: 'ZZ-text', ...values };
}

function stored(row: number, values: Partial<StoredCell> = {}): StoredCell {
  return { ...cell(row), id: row, settled: true, ...values };
}

function place(before: StoredCell[], after: UnreadCell[]) {
  const { moved, displaced } = placeCells(before, after);
  return { moved: Object.fromEntries(moved), displaced };
}

describe('placeCells', () => {
  it('leaves cells at their addresses when the sheet did not change', () => {
    expect(place([stored(5), stored(9)], [cell(5), cell(9)])).toEqual({ moved: {}, displaced: [] });
  });

  it('moves cells down with their rows when a row is added above them', () => {
    expect(place([stored(5), stored(6)], [cell(6), cell(7)])).toEqual({
      moved: { 5: 'B6', 6: 'B7' },
      displaced: [],
    });
  });

  it('moves only the cells below the added row', () => {
    expect(place([stored(5), stored(9)], [cell(5), cell(10)])).toEqual({
      moved: { 9: 'B10' },
      displaced: [],
    });
  });

  it('moves cells up when a row above them is deleted', () => {
    expect(place([stored(5), stored(9)], [cell(4), cell(8)])).toEqual({
      moved: { 5: 'B4', 9: 'B8' },
      displaced: [],
    });
  });

  it('compares rows as numbers', () => {
    expect(place([stored(9), stored(10)], [cell(10), cell(11)])).toEqual({
      moved: { 9: 'B10', 10: 'B11' },
      displaced: [],
    });
  });

  it('keeps settled cells in place when a new unread cell joins them', () => {
    expect(place([stored(5)], [cell(5), cell(9)])).toEqual({ moved: {}, displaced: [] });
  });

  it('displaces a settled cell when a cell of another kind now has its address', () => {
    expect(place([stored(5)], [cell(5, { seen: 'ZZ-no date' })])).toEqual({
      moved: {},
      displaced: [5],
    });
  });

  it('displaces the cells it cannot follow, and not one that only left', () => {
    expect(place([stored(5), stored(6)], [cell(6), cell(12), cell(13)])).toEqual({
      moved: {},
      displaced: [6],
    });
  });

  it('does not follow a cell when one was read above it and a new one came below', () => {
    expect(place([stored(5), stored(9)], [cell(9), cell(12)])).toEqual({
      moved: {},
      displaced: [9],
    });
  });

  it('follows cells within one file, sheet and column only', () => {
    expect(
      place(
        [stored(5)],
        [
          cell(6, { sheet: 'ZZ-two' }),
          cell(6, { file: 'ZZ-april.xlsx' }),
          cell(6, { range: 'C6' }),
        ],
      ),
    ).toEqual({ moved: {}, displaced: [] });
  });
});
