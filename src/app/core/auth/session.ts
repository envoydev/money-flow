import { Injectable, computed, signal } from '@angular/core';
import { User } from '../api/api-types';

export type SessionState =
  { kind: 'unknown' } | { kind: 'signed-out' } | { kind: 'signed-in'; user: User };

@Injectable({ providedIn: 'root' })
export class Session {
  readonly #state = signal<SessionState>({ kind: 'unknown' });

  readonly state = this.#state.asReadonly();
  readonly user = computed(() => {
    const state = this.#state();
    return state.kind === 'signed-in' ? state.user : undefined;
  });

  signIn(user: User): void {
    this.#state.set({ kind: 'signed-in', user });
  }

  signOut(): void {
    this.#state.set({ kind: 'signed-out' });
  }
}
