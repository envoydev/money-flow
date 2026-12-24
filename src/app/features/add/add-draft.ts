import { Injectable } from '@angular/core';

export type AddKind = 'spend' | 'income';

export interface AddDraft {
  kind: AddKind;
  occurredOn: string;
  amount: string;
  refund: boolean;
  currency: string;
  note: string;
  category: string;
  accountId: string;
  /** The stored name of the saving that pays, in the currency of the draft; '' for none. */
  saving: string;
  labels: string[];
  counted: boolean;
  cameBack: boolean;
  notPaid: boolean;
  leftOver: boolean;
}

interface StoredDraft {
  userId: number;
  draft: AddDraft;
}

const STORAGE_KEY = 'money-flow.add-draft';
const TEXT_FIELDS = [
  'occurredOn',
  'amount',
  'currency',
  'note',
  'category',
  'accountId',
  'saving',
] as const;
const FLAG_FIELDS = ['refund', 'counted', 'cameBack', 'notPaid', 'leftOver'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isDraft(value: unknown): value is AddDraft {
  if (!isRecord(value)) return false;
  return (
    (value['kind'] === 'spend' || value['kind'] === 'income') &&
    TEXT_FIELDS.every((field) => typeof value[field] === 'string') &&
    FLAG_FIELDS.every((field) => typeof value[field] === 'boolean') &&
    Array.isArray(value['labels']) &&
    value['labels'].every((label) => typeof label === 'string')
  );
}

function isStoredDraft(value: unknown): value is StoredDraft {
  return isRecord(value) && typeof value['userId'] === 'number' && isDraft(value['draft']);
}

// sessionStorage throws in some private modes; then no draft is kept.
@Injectable({ providedIn: 'root' })
export class AddDraftStore {
  save(userId: number, draft: AddDraft): void {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, draft } satisfies StoredDraft));
    } catch {
      return;
    }
  }

  /** Reads and clears: a draft comes back once, and only for the user who left it. */
  take(userId: number): AddDraft | undefined {
    let stored: unknown;
    try {
      const text = sessionStorage.getItem(STORAGE_KEY);
      sessionStorage.removeItem(STORAGE_KEY);
      stored = text === null ? undefined : JSON.parse(text);
    } catch {
      return undefined;
    }
    return isStoredDraft(stored) && stored.userId === userId ? stored.draft : undefined;
  }

  clear(): void {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      return;
    }
  }
}
