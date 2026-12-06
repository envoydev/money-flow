import { computed, DestroyRef, DOCUMENT, inject, Injectable, signal } from '@angular/core';

import { DbFile, FilePermissionError, type OpenedFile } from './db-file';
import { DB_LOCK } from './db-lock';
import { migrate } from './migrations';
import { type SqlParams, type SqliteDb, SqliteEngine } from './sqlite-engine';

export type DbState =
  | { readonly kind: 'no-file' }
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'needs-permission'; readonly name: string }
  | { readonly kind: 'opening' }
  | { readonly kind: 'open'; readonly name: string }
  | { readonly kind: 'locked-elsewhere' }
  | { readonly kind: 'save-failed'; readonly name: string; readonly message: string }
  | { readonly kind: 'error'; readonly message: string };

interface OpenDatabase {
  readonly db: SqliteDb;
  readonly file: OpenedFile;
}

@Injectable({ providedIn: 'root' })
export class DatabaseService {
  readonly #engine = inject(SqliteEngine);
  readonly #dbFile = inject(DbFile);
  readonly #lock = inject(DB_LOCK);

  readonly #state = signal<DbState>({ kind: 'no-file' });
  readonly #revision = signal(0);
  readonly #opens = signal(0);
  readonly #pendingSaves = signal(0);
  #current: OpenDatabase | undefined;
  #saveChain: Promise<void> = Promise.resolve();

  readonly state = this.#state.asReadonly();
  readonly revision = this.#revision.asReadonly();
  readonly opens = this.#opens.asReadonly();
  readonly hasUnsavedChanges = computed(
    () => this.#pendingSaves() > 0 || this.#state().kind === 'save-failed',
  );
  readonly canSwitchFile = computed(
    () => !this.hasUnsavedChanges() && this.#state().kind !== 'opening',
  );

  constructor() {
    const win = inject(DOCUMENT).defaultView;
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (this.hasUnsavedChanges()) {
        event.preventDefault();
      }
    };
    win?.addEventListener('beforeunload', onBeforeUnload);
    inject(DestroyRef).onDestroy(() => {
      win?.removeEventListener('beforeunload', onBeforeUnload);
      this.#current?.db.close();
    });
  }

  async init(): Promise<void> {
    if (this.#dbFile.support() === 'unsupported') {
      this.#state.set({ kind: 'unsupported' });
      return;
    }
    this.#state.set({ kind: 'opening' });
    try {
      const restored = await this.#dbFile.restore();
      if (restored.kind === 'none') {
        this.#state.set({ kind: 'no-file' });
      } else if (restored.kind === 'needs-permission') {
        this.#state.set({ kind: 'needs-permission', name: restored.name });
      } else {
        await this.#open(restored.file);
      }
    } catch (error) {
      this.#fail(error);
    }
  }

  create(): Promise<void> {
    return this.#switchTo(() => this.#dbFile.create());
  }

  pick(): Promise<void> {
    return this.#switchTo(() => this.#dbFile.pick());
  }

  reopen(): Promise<void> {
    return this.#switchTo(() => this.#dbFile.reopen());
  }

  retrySave(): Promise<void> {
    return this.#queueSave();
  }

  whenSaved(): Promise<void> {
    return this.#saveChain;
  }

  select<T>(sql: string, params?: SqlParams): T[] {
    return this.#require().db.select<T>(sql, params);
  }

  async run(sql: string, params?: SqlParams): Promise<void> {
    const { db } = this.#require();
    db.transaction(() => {
      db.run(sql, params);
    });
    this.#revision.update((value) => value + 1);
    await this.#queueSave();
  }

  async #switchTo(choose: () => Promise<OpenedFile | undefined>): Promise<void> {
    if (!this.canSwitchFile()) {
      return;
    }
    let file: OpenedFile | undefined;
    try {
      file = await choose();
    } catch (error) {
      if (error instanceof FilePermissionError) {
        return;
      }
      this.#fail(error);
      return;
    }
    if (file !== undefined && this.canSwitchFile()) {
      await this.#open(file);
    }
  }

  async #open(file: OpenedFile): Promise<void> {
    this.#state.set({ kind: 'opening' });
    let db: SqliteDb | undefined;
    let migrated: boolean;
    try {
      if (!(await this.#lock.acquire())) {
        this.#state.set({ kind: 'locked-elsewhere' });
        return;
      }
      db = await this.#engine.open(await file.read());
      const { from, to } = migrate(db);
      migrated = from !== to;
    } catch (error) {
      db?.close();
      await this.#settleSaves();
      this.#closeCurrent();
      if (error instanceof DOMException && error.name === 'NotFoundError') {
        await file.forget().catch((forgetError: unknown) => {
          console.error(
            'money-flow: forgetting the file failed',
            file.name,
            errorName(forgetError),
          );
        });
      }
      this.#fail(error, file.name);
      return;
    }
    await this.#settleSaves();
    this.#closeCurrent();
    this.#current = { db, file };
    this.#state.set({ kind: 'open', name: file.name });
    this.#revision.update((value) => value + 1);
    this.#opens.update((value) => value + 1);
    file.remember().catch((error: unknown) => {
      console.error('money-flow: remembering the file failed', file.name, errorName(error));
    });
    if (migrated) {
      void this.#queueSave();
    }
  }

  #queueSave(): Promise<void> {
    const current = this.#require();
    this.#pendingSaves.update((count) => count + 1);
    const save = this.#saveChain.then(async () => {
      try {
        await current.file.write(current.db.export());
        if (this.#current === current) {
          this.#state.set({ kind: 'open', name: current.file.name });
        }
      } catch (error) {
        console.error('money-flow: save failed', current.file.name, errorName(error));
        if (this.#current === current) {
          this.#state.set({
            kind: 'save-failed',
            name: current.file.name,
            message: errorMessage(error),
          });
        }
      } finally {
        this.#pendingSaves.update((count) => count - 1);
      }
    });
    this.#saveChain = save;
    return save;
  }

  #require(): OpenDatabase {
    if (this.#current === undefined) {
      throw new Error('No database file is open.');
    }
    return this.#current;
  }

  async #settleSaves(): Promise<void> {
    let chain: Promise<void>;
    do {
      chain = this.#saveChain;
      await chain;
    } while (chain !== this.#saveChain);
  }

  #closeCurrent(): void {
    this.#current?.db.close();
    this.#current = undefined;
  }

  #fail(error: unknown, name?: string): void {
    console.error('money-flow: open failed', name ?? '', errorName(error));
    const message = errorMessage(error);
    this.#state.set({
      kind: 'error',
      message: name === undefined ? message : `${name}: ${message}`,
    });
  }
}

function errorName(error: unknown): string {
  return error instanceof Error || error instanceof DOMException ? error.name : typeof error;
}

function errorMessage(error: unknown): string {
  return error instanceof Error || error instanceof DOMException ? error.message : 'Unknown error.';
}
