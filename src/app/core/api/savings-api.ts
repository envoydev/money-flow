import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { sendApi } from './api-error';

const SAVINGS_URL = '/api/savings';

export interface SavingsGoal {
  readonly targetMinor: number;
  readonly dueOn: string | null;
}

export interface SavingsLine {
  readonly category: string;
  readonly kind: 'savings' | 'pot';
  /** Null for a saving that holds no money and no goal yet. */
  readonly currency: string | null;
  /** Null for a pot, whose starting money is not known. */
  readonly savedMinor: number | null;
  readonly depositsMinor: number;
  readonly withdrawalsMinor: number;
  readonly goal: SavingsGoal | null;
}

@Injectable({ providedIn: 'root' })
export class SavingsApi {
  readonly #http = inject(HttpClient);

  /** Deposits and withdrawals of the period that starts on the day, and what is saved at its end. */
  list(period: string): Promise<{ readonly items: readonly SavingsLine[] }> {
    return sendApi(this.#http.get<{ items: SavingsLine[] }>(SAVINGS_URL, { params: { period } }));
  }

  /** Answers the saving that exists already when the name is taken (`created: false`). */
  create(
    name: string,
    nameUk?: string,
  ): Promise<{ readonly category: string; readonly created: boolean }> {
    const body = { name: name.trim(), ...(nameUk === undefined ? {} : { nameUk }) };
    return sendApi(this.#http.post<{ category: string; created: boolean }>(SAVINGS_URL, body));
  }

  setGoal(category: string, currency: string, goal: SavingsGoal): Promise<SavingsGoal> {
    return sendApi(
      this.#http.put<SavingsGoal>(`${SAVINGS_URL}/goals`, { category, currency, ...goal }),
    );
  }

  async removeGoal(category: string, currency: string): Promise<void> {
    await sendApi(
      this.#http.delete<void>(`${SAVINGS_URL}/goals`, { params: { category, currency } }),
    );
  }
}
