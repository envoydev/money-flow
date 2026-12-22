import { Injectable, effect, inject, signal, untracked } from '@angular/core';

/** Says that a record was saved, changed or deleted outside the page that is open. */
@Injectable({ providedIn: 'root' })
export class RecordsChanged {
  readonly #count = signal(0);
  readonly count = this.#count.asReadonly();

  notify(): void {
    this.#count.update((count) => count + 1);
  }
}

/** Call it in an injection context with every resource whose numbers a saved record can change. */
export function injectReloadOnChange(...resources: readonly { reload(): unknown }[]): void {
  const changed = inject(RecordsChanged);
  let seen = changed.count();
  effect(() => {
    const count = changed.count();
    if (count === seen) return;
    seen = count;
    untracked(() => {
      for (const resource of resources) resource.reload();
    });
  });
}
