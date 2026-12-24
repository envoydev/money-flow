import { foldName } from '../names/names.ts';

/**
 * Who named the account of a record. NULL in the table is the user, when the record was added or paid
 * in the app: the only account that moves its balance.
 */
export type StorageBasis = 'bank' | 'guess' | 'chosen' | 'cleared';

/** Where a record comes from and which place paid it, after a change. */
export interface AccountOwner {
  readonly fromSheet: boolean;
  readonly fromBank: boolean;
  /** A bill that was paid in the app. */
  readonly paidInApp: boolean;
  readonly storageId: number | null;
  readonly saving: string | null;
}

/** The basis of an account that the user names or clears on a saved record. */
export function basisAfterChange(record: AccountOwner): StorageBasis | null {
  const typedInApp = !record.fromSheet && !record.fromBank;
  if (typedInApp || record.paidInApp) return null;
  if (record.storageId !== null) return 'chosen';
  return record.saving === null ? 'cleared' : null;
}

export interface Marks {
  readonly category: string | null;
  readonly labels: readonly string[];
  readonly counted: boolean;
  readonly cameBack: boolean;
}

/** Whether a change leaves every mark of a record as it is; a mark that it does not name stays. */
export function sameMarks(
  stored: Marks,
  next: Pick<Marks, 'category' | 'labels'> & Partial<Marks>,
): boolean {
  const folded = (labels: readonly string[]) => [...new Set(labels.map(foldName))].sort();
  return (
    foldName(stored.category ?? '') === foldName(next.category ?? '') &&
    JSON.stringify(folded(stored.labels)) === JSON.stringify(folded(next.labels)) &&
    (next.counted ?? stored.counted) === stored.counted &&
    (next.cameBack ?? stored.cameBack) === stored.cameBack
  );
}
