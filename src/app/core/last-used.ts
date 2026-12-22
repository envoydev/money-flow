import { Injectable } from '@angular/core';

export interface LastUsedValues {
  readonly category?: string;
  readonly account?: number;
}

const STORAGE_KEY = 'money-flow.last-used';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readAll(): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** The category and account a user saved with last, kept per user in the browser. */
@Injectable({ providedIn: 'root' })
export class LastUsed {
  read(userId: number): LastUsedValues {
    const entry = readAll()[String(userId)];
    if (!isRecord(entry)) return {};
    const { category, account } = entry;
    return {
      ...(typeof category === 'string' && category !== '' ? { category } : {}),
      ...(typeof account === 'number' && Number.isInteger(account) ? { account } : {}),
    };
  }

  /** Keeps what the other field held before; localStorage can be off, then nothing is kept. */
  write(userId: number, values: LastUsedValues): void {
    const all = readAll();
    const merged: LastUsedValues = { ...this.read(userId), ...values };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...all, [String(userId)]: merged }));
    } catch {
      return;
    }
  }

  clear(userId: number): void {
    const { [String(userId)]: _gone, ...others } = readAll();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(others));
    } catch {
      return;
    }
  }
}
