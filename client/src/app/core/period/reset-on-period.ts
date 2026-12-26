import { linkedSignal, type WritableSignal } from '@angular/core';

/** A signal a page writes to, which goes back to `initial` when the selected period changes. */
export function resetOnPeriod<T>(start: () => string | undefined, initial: T): WritableSignal<T> {
  return linkedSignal<string | undefined, T>({ source: start, computation: () => initial });
}
