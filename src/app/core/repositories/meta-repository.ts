import { computed, inject, Injectable, type Signal } from '@angular/core';

import { DatabaseService } from '../db/database';

export interface DbInfo {
  readonly schemaVersion: number;
  readonly createdAt: string;
  readonly lastOpenedAt: string | undefined;
}

@Injectable({ providedIn: 'root' })
export class MetaRepository {
  readonly #database = inject(DatabaseService);

  readonly info: Signal<DbInfo | undefined> = computed(() => {
    this.#database.revision();
    const state = this.#database.state();
    if (state.kind !== 'open' && state.kind !== 'save-failed') {
      return undefined;
    }
    const [version] = this.#database.select<{ user_version: number }>('PRAGMA user_version');
    const rows = this.#database.select<{ key: string; value: string }>(
      "SELECT key, value FROM app_meta WHERE key IN ('created_at', 'last_opened_at')",
    );
    const values = new Map(rows.map((row) => [row.key, row.value]));
    return {
      schemaVersion: version?.user_version ?? 0,
      createdAt: values.get('created_at') ?? '',
      lastOpenedAt: values.get('last_opened_at'),
    };
  });

  recordOpened(now: string): Promise<void> {
    return this.#database.run(
      "INSERT INTO app_meta (key, value) VALUES ('last_opened_at', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      [now],
    );
  }
}
