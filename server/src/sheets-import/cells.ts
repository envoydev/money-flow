import type { UnreadCell } from './doubles.ts';

export interface StoredCell extends UnreadCell {
  readonly id: number;
  /** Dismissed, or recorded with a record of the user. */
  readonly settled: boolean;
}

export interface PlacedCells {
  /** From the id of a cell to its new range. */
  readonly moved: ReadonlyMap<number, string>;
  /** The cells whose address now holds a cell that may be another one. */
  readonly displaced: readonly number[];
}

const addressOf = ({ file, sheet, range }: UnreadCell): string =>
  JSON.stringify([file, sheet, range]);

const groupOf = ({ file, sheet, range, seen }: UnreadCell): string =>
  JSON.stringify([file, sheet, seen, range.replaceAll(/[0-9]+/g, '')]);

const rowOf = ({ range }: UnreadCell): number => Number(/[0-9]+/.exec(range)?.[0]);

const byRow = (a: UnreadCell, b: UnreadCell): number => rowOf(a) - rowOf(b);

/** Rows added, or rows deleted, above cells move each one at least as far as the one above it. */
function movedTogether(before: readonly UnreadCell[], after: readonly UnreadCell[]): boolean {
  if (before.length !== after.length) return false;
  const steps = after.map((cell, index) => rowOf(cell) - rowOf(before[index] ?? cell));
  const grows = (sign: 1 | -1) =>
    steps.every((step, index) => step * sign >= Math.max(0, (steps[index - 1] ?? 0) * sign));
  return grows(1) || grows(-1);
}

/**
 * Finds where each cell of the last import is now. An unread cell has no value to know it by, only
 * its kind, so cells are followed in their order down one column; an unclear order is not guessed.
 */
export function placeCells(
  before: readonly StoredCell[],
  after: readonly UnreadCell[],
): PlacedCells {
  const groups = Map.groupBy(after, groupOf);
  const placed = new Set<number>();
  const moved = new Map<number, string>();
  for (const [group, cells] of Map.groupBy(before, groupOf)) {
    const now = (groups.get(group) ?? []).toSorted(byRow);
    const was = cells.toSorted(byRow);
    const ranges = new Set(now.map((cell) => cell.range));
    const stayed = was.filter((cell) => ranges.has(cell.range));
    if (stayed.length === was.length || stayed.length === now.length) {
      for (const cell of stayed) placed.add(cell.id);
    } else if (movedTogether(was, now)) {
      for (const [index, cell] of was.entries()) {
        const range = now[index]?.range ?? cell.range;
        placed.add(cell.id);
        if (range !== cell.range) moved.set(cell.id, range);
      }
    }
  }
  const taken = new Set(after.map(addressOf));
  const displaced = before
    .filter((cell) => !placed.has(cell.id) && taken.has(addressOf(cell)))
    .map((cell) => cell.id);
  return { moved, displaced };
}
