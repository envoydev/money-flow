import type { Direction } from '../records/repository.ts';

export interface SheetRecord {
  readonly extractId: string;
  readonly file: string;
  readonly sheet: string;
  readonly range: string;
  readonly day: string | null;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly text: string | null;
  /** What the sheet said: 'planned' for a bill that the user paid in the app. */
  readonly direction: Direction;
}

export interface MarkedRecord extends SheetRecord {
  readonly recordId: number;
}

export interface PlacedMarks {
  /** From the extract id of the marked record to the id of the record that gets the mark. */
  readonly targets: ReadonlyMap<string, string>;
  readonly moved: number;
  /** The ids of the marked records with no clear target. */
  readonly lost: readonly number[];
}

const valuesOf = (record: SheetRecord, day: string | null = record.day): string =>
  JSON.stringify([
    record.file,
    record.sheet,
    day,
    record.amountMinor,
    record.currency,
    record.text,
  ]);

const rowOf = (record: SheetRecord): string => `${record.direction} ${valuesOf(record)}`;

function countRows(records: readonly SheetRecord[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const record of records) {
    const row = rowOf(record);
    counts.set(row, (counts.get(row) ?? 0) + 1);
  }
  return counts;
}

/** The records whose values and direction stand in their sheet more often than at the last import. */
export function freshRecords(
  before: readonly SheetRecord[],
  after: readonly SheetRecord[],
): readonly SheetRecord[] {
  const counts = countRows(before);
  const now = countRows(after);
  return after.filter((record) => {
    const row = rowOf(record);
    return (now.get(row) ?? 0) > (counts.get(row) ?? 0);
  });
}

/**
 * Finds the record of the new import that each marked record became. An address names a place and not
 * a record, so a mark goes only where its values lead; with more than one answer it is lost.
 */
export function placeMarks(
  marked: readonly MarkedRecord[],
  before: readonly SheetRecord[],
  after: readonly SheetRecord[],
): PlacedMarks {
  const byId = new Map(after.map((record) => [record.extractId, record]));
  const targets = new Map<string, string>();
  const settled = new Set<string>();
  for (const mark of marked) {
    const own = byId.get(mark.extractId);
    if (own && rowOf(own) === rowOf(mark)) {
      targets.set(mark.extractId, own.extractId);
      settled.add(own.extractId);
    }
  }

  const countBefore = countRows(before);
  const equalRows = Map.groupBy(after, rowOf);
  const fresh = freshRecords(before, after).filter((record) => !settled.has(record.extractId));
  const freshByValues = Map.groupBy(fresh, (record) => valuesOf(record));
  const freshOnAnyDay = Map.groupBy(fresh, (record) => valuesOf(record, null));

  const targetOf = (mark: MarkedRecord): SheetRecord | undefined => {
    const row = rowOf(mark);
    const equal = equalRows.get(row) ?? [];
    const sameValues =
      mark.direction === 'planned' && mark.day === null ? freshOnAnyDay : freshByValues;
    const changed = (sameValues.get(valuesOf(mark)) ?? []).filter(
      (record) => rowOf(record) !== row,
    );
    if (equal.length >= (countBefore.get(row) ?? 0)) {
      return equal.length === 1 && changed.length === 0 ? equal[0] : undefined;
    }
    const inOwnCell = changed.find((record) => record.extractId === mark.extractId);
    return inOwnCell ?? (equal.length === 0 && changed.length === 1 ? changed[0] : undefined);
  };

  const claims = marked
    .filter((mark) => !targets.has(mark.extractId))
    .map((mark) => ({ mark, target: targetOf(mark)?.extractId }));
  const claimed = Map.groupBy(claims, (claim) => claim.target);
  const lost: number[] = [];
  let moved = 0;
  for (const { mark, target } of claims) {
    if (target === undefined || settled.has(target) || claimed.get(target)?.length !== 1) {
      lost.push(mark.recordId);
      continue;
    }
    targets.set(mark.extractId, target);
    if (target !== mark.extractId) moved += 1;
  }
  return { targets, moved, lost };
}
