import { Injectable, effect, inject, signal, untracked, type Signal } from '@angular/core';

/** Says that a record was saved, changed or deleted outside the page that is open. */
@Injectable({ providedIn: 'root' })
export class RecordsChanged {
  readonly #count = signal(0);
  readonly count = this.#count.asReadonly();

  notify(): void {
    this.#count.update((count) => count + 1);
  }
}

export interface ReloadedOnChange {
  reload(): unknown;
  readonly isLoading: Signal<boolean>;
}

/**
 * Returns a request to read the resources again, for after a write. reload() does nothing while a
 * load runs, and that load may have read before the write, so the request waits for it to end.
 */
export function injectQueuedReload(...resources: readonly ReloadedOnChange[]): () => void {
  const requested = signal(0);
  for (const resource of resources) {
    let seen = 0;
    effect(() => {
      if (requested() === seen || resource.isLoading()) return;
      seen = requested();
      untracked(() => resource.reload());
    });
  }
  return () => requested.update((count) => count + 1);
}

/** Call it in an injection context with every resource whose numbers a saved record can change. */
export function injectReloadOnChange(...resources: readonly ReloadedOnChange[]): void {
  const changed = inject(RecordsChanged);
  const reload = injectQueuedReload(...resources);
  let seen = changed.count();
  effect(() => {
    if (changed.count() === seen) return;
    seen = changed.count();
    untracked(reload);
  });
}
