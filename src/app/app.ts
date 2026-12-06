import { Component, computed, effect, inject, untracked } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { DatabaseService } from './core/db/database';
import { MetaRepository } from './core/repositories/meta-repository';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  readonly #database = inject(DatabaseService);
  readonly #meta = inject(MetaRepository);

  protected readonly state = this.#database.state;
  protected readonly canSwitchFile = this.#database.canSwitchFile;
  protected readonly unsupported = computed(() => this.state().kind === 'unsupported');
  protected readonly reopenName = computed(() => {
    const state = this.state();
    return state.kind === 'needs-permission' ? state.name : undefined;
  });
  protected readonly saveFailed = computed(() => this.state().kind === 'save-failed');
  protected readonly status = computed(() => {
    const state = this.state();
    switch (state.kind) {
      case 'no-file':
        return 'No database open';
      case 'unsupported':
        return 'Use Chrome or Edge: this browser cannot open files on your disk.';
      case 'needs-permission':
        return `${state.name} needs your permission again`;
      case 'opening':
        return 'Opening…';
      case 'open':
        return state.name;
      case 'locked-elsewhere':
        return 'The database is open in another tab. Close it there, then reload this tab.';
      case 'save-failed':
        return `${state.name}: changes are not saved. ${state.message}`;
      case 'error':
        return state.message;
    }
  });

  protected readonly alert = computed(() => {
    const kind = this.state().kind;
    return kind === 'save-failed' || kind === 'error' ? this.status() : undefined;
  });

  constructor() {
    effect(() => {
      if (this.#database.opens() > 0) {
        untracked(() => {
          this.#meta.recordOpened(new Date().toISOString()).catch((error: unknown) => {
            console.error(
              'money-flow: recording the open time failed',
              error instanceof Error ? error.name : typeof error,
            );
          });
        });
      }
    });
  }

  protected create(): void {
    void this.#database.create();
  }

  protected open(): void {
    void this.#database.pick();
  }

  protected reopen(): void {
    void this.#database.reopen();
  }

  protected retrySave(): void {
    void this.#database.retrySave();
  }
}
