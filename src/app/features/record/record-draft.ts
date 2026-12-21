import { Injectable } from '@angular/core';
import type { Direction } from '../../core/api/api-types';
import { DIRECTIONS } from '../../core/directions';

export interface RecordDraft {
  occurredOn: string;
  amount: string;
  refund: boolean;
  currency: string;
  direction: Direction;
  label: string;
  storageId: string;
  block: string;
  labels: string[];
  counted: boolean;
}

/** A draft saved before the counted mark existed has none. */
type SavedDraft = Omit<RecordDraft, 'counted'> & { counted?: boolean };

interface StoredDraft {
  userId: number;
  draft: SavedDraft;
}

const STORAGE_KEY = 'money-flow.record-draft';
const TEXT_FIELDS = ['occurredOn', 'amount', 'currency', 'label', 'storageId', 'block'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isDraft(value: unknown): value is SavedDraft {
  if (!isRecord(value)) return false;
  return (
    TEXT_FIELDS.every((field) => typeof value[field] === 'string') &&
    typeof value['refund'] === 'boolean' &&
    ['boolean', 'undefined'].includes(typeof value['counted']) &&
    Array.isArray(value['labels']) &&
    value['labels'].every((label) => typeof label === 'string') &&
    DIRECTIONS.some((direction) => direction === value['direction'])
  );
}

function isStoredDraft(value: unknown): value is StoredDraft {
  return isRecord(value) && typeof value['userId'] === 'number' && isDraft(value['draft']);
}

// sessionStorage throws in some private modes; then no draft is kept, as before.
@Injectable({ providedIn: 'root' })
export class RecordDraftStore {
  save(userId: number, draft: RecordDraft): void {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, draft } satisfies StoredDraft));
    } catch {
      return;
    }
  }

  take(userId: number): RecordDraft | undefined {
    let stored: unknown;
    try {
      const text = sessionStorage.getItem(STORAGE_KEY);
      sessionStorage.removeItem(STORAGE_KEY);
      stored = text === null ? undefined : JSON.parse(text);
    } catch {
      return undefined;
    }
    if (!isStoredDraft(stored) || stored.userId !== userId) return undefined;
    return { ...stored.draft, counted: stored.draft.counted ?? true };
  }

  clear(): void {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      return;
    }
  }
}
