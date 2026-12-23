import type { Direction } from '../records/repository.ts';
import type { SheetRecord } from './marks.ts';

export interface UnreadCell {
  readonly file: string;
  readonly sheet: string;
  readonly range: string;
  /** The kind of the cell, such as 'text in an amount cell'; many cells of a sheet share one. */
  readonly seen: string | null;
}

/** A record that the user added for a cell the tools could not read. */
export interface CellRecord extends UnreadCell {
  readonly recordId: number;
  readonly amountMinor: number;
  readonly currency: string;
}

/** A record that `bank:add` made from a payment in the bank. */
export interface BankRecord {
  readonly recordId: number;
  readonly day: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly direction: Direction;
}

export interface Double {
  readonly recordId: number;
  /** The address of the sheet record that may be the same purchase. */
  readonly range: string;
}

interface Span {
  readonly row: number;
  readonly from: number;
  readonly to: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const BANK_DELAY_DAYS = 2;
const ROUNDING_MINOR = 100;
const CELL_RANGE = /^([A-Z]{1,3})([1-9][0-9]*)(?::([A-Z]{1,3})\2)?$/;

function columnNumber(letters: string): number {
  return [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
}

/** The tools write one cell ('B1') or a part of one row ('A1:C1'). */
function spanOf(range: string): Span | undefined {
  const [, first, row, last = first] = CELL_RANGE.exec(range) ?? [];
  if (first === undefined || last === undefined) return undefined;
  return { row: Number(row), from: columnNumber(first), to: columnNumber(last) };
}

function rangesMeet(a: string, b: string): boolean {
  const [left, right] = [spanOf(a), spanOf(b)];
  if (!left || !right) return false;
  return left.row === right.row && left.from <= right.to && right.from <= left.to;
}

/**
 * Finds the records the user added for an unread cell that the sheet may now hold as well. Only a
 * fresh sheet record counts, because a new row moves its neighbours onto the old addresses.
 */
export function findDoubles(
  added: readonly CellRecord[],
  unreadBefore: readonly UnreadCell[],
  unread: readonly UnreadCell[],
  fresh: readonly SheetRecord[],
): readonly Double[] {
  const kindOf = ({ file, sheet, seen }: UnreadCell) => JSON.stringify([file, sheet, seen]);
  const before = Map.groupBy(unreadBefore, kindOf);
  const now = Map.groupBy(unread, kindOf);
  return added.flatMap((cell) => {
    const kind = kindOf(cell);
    const wasRead = (now.get(kind)?.length ?? 0) < (before.get(kind)?.length ?? 0);
    const inSheet = fresh.filter(({ file, sheet }) => file === cell.file && sheet === cell.sheet);
    const match =
      inSheet.find((record) => rangesMeet(record.range, cell.range)) ??
      inSheet.find(
        ({ amountMinor, currency }) =>
          wasRead && amountMinor === cell.amountMinor && currency === cell.currency,
      );
    return match ? [{ recordId: cell.recordId, range: match.range }] : [];
  });
}

/** The bank can book a payment up to 2 days after the day that the user wrote in the sheet. */
function daysMeet(bankDay: string, { day, periodStart, periodEnd }: SheetRecord): boolean {
  if (day === null) return periodStart <= bankDay && bankDay <= periodEnd;
  const daysLater = (Date.parse(bankDay) - Date.parse(day)) / DAY_MS;
  return daysLater >= 0 && daysLater <= BANK_DELAY_DAYS;
}

/** Finds the records added from the bank that a fresh sheet record may hold as well. */
export function findBankDoubles(
  fromBank: readonly BankRecord[],
  fresh: readonly SheetRecord[],
): readonly Double[] {
  return fromBank.flatMap((payment) => {
    const match = fresh.find(
      (record) =>
        record.direction === payment.direction &&
        record.currency === payment.currency &&
        Math.abs(record.amountMinor - payment.amountMinor) <= ROUNDING_MINOR &&
        daysMeet(payment.day, record),
    );
    return match ? [{ recordId: payment.recordId, range: match.range }] : [];
  });
}
