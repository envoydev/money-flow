import { Injectable, signal, type Signal } from '@angular/core';

export type AddTab = 'spend' | 'income' | 'move';

export interface AddRequest {
  readonly tab: AddTab;
  readonly category?: string;
  /** The category of the list the form is opened from: a saving opens Move, any other one Spend. */
  readonly fromList?: string;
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

/** What a page starts the form with; `period: undefined` keeps the shown period out. */
export type PageAddRequest = Omit<Partial<AddRequest>, 'period'> & {
  readonly period?: string | undefined;
};

/** Pages ask for the Add form here; the shell alone loads it, so no page imports features/add. */
@Injectable({ providedIn: 'root' })
export class AddOpener {
  readonly #request = signal<AddRequest | null>(null);
  readonly request = this.#request.asReadonly();
  #page: Signal<Partial<AddRequest>> | undefined;

  open(request: Partial<AddRequest> = {}): void {
    this.#request.set({ tab: 'spend', ...request });
  }

  /** The open page leaves its request here; the returned function takes back only that one. */
  offer(request: Signal<Partial<AddRequest>>): () => void {
    this.#page = request;
    return () => {
      if (this.#page === request) this.#page = undefined;
    };
  }

  /** Opens the form as the open page's own Add button does. */
  openFromPage(): void {
    this.open(this.#page?.());
  }

  close(): void {
    this.#request.set(null);
  }
}
