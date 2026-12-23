import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { filter } from 'rxjs';
import { localToday } from './dates';
import { RecordsChanged } from './records-changed';

/** The local day for a signal to read: an open tab can stay past midnight. */
@Injectable({ providedIn: 'root' })
export class LocalDay {
  readonly #rereads = signal(0);
  readonly day;

  constructor() {
    const document = inject(DOCUMENT);
    const changed = inject(RecordsChanged);
    this.day = computed(() => {
      // The clock is no signal, so these two say when to read it again.
      this.#rereads();
      changed.count();
      return localToday();
    });
    const reread = (): void => this.#rereads.update((count) => count + 1);
    // Not NavigationEnd: the new page exists by then and would load with the old day.
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof NavigationStart),
        takeUntilDestroyed(),
      )
      .subscribe(reread);
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') reread();
    };
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', onVisible));
  }
}
