import { Injectable, signal } from '@angular/core';

export type AddTab = 'spend' | 'income' | 'move';

export interface AddRequest {
  readonly tab: AddTab;
  readonly category?: string;
  /** The savings category a move starts from or ends in. */
  readonly saving?: string;
  /** Money leaves the saving instead of entering it. */
  readonly takeOut?: boolean;
  /** The currency the saving holds. */
  readonly currency?: string;
  readonly account?: number;
  /** The unsettled workbook cell a saved record settles. */
  readonly cellId?: number;
  readonly period?: string;
  /** A spend still to pay, such as a new bill. */
  readonly notPaid?: boolean;
}

/** Pages ask for the Add form here; the shell alone loads it, so no page imports features/add. */
@Injectable({ providedIn: 'root' })
export class AddOpener {
  readonly #request = signal<AddRequest | null>(null);
  readonly request = this.#request.asReadonly();

  open(request: Partial<AddRequest> = {}): void {
    this.#request.set({ tab: 'spend', ...request });
  }

  close(): void {
    this.#request.set(null);
  }
}
