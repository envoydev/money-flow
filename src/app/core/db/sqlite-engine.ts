import { inject, Injectable } from '@angular/core';
import type { BindingSpec, Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';

import { SQLITE_LOADER } from './sqlite-loader';

export class NotADatabaseError extends Error {
  override readonly name = 'NotADatabaseError';
}

export type SqlParams = BindingSpec;

export interface SqliteDb {
  select<T>(sql: string, params?: SqlParams): T[];
  run(sql: string, params?: SqlParams): void;
  transaction<T>(fn: () => T): T;
  export(): Uint8Array;
  close(): void;
}

@Injectable({ providedIn: 'root' })
export class SqliteEngine {
  readonly #loader = inject(SQLITE_LOADER);
  #sqlite: Promise<Sqlite3Static> | undefined;

  async open(bytes?: Uint8Array): Promise<SqliteDb> {
    const sqlite3 = await (this.#sqlite ??= this.#loader().catch((error: unknown) => {
      this.#sqlite = undefined;
      throw error;
    }));
    const db = new sqlite3.oo1.DB(':memory:', 'c');
    try {
      if (bytes !== undefined && bytes.byteLength > 0) {
        deserialize(sqlite3, db, bytes);
      }
      assertDatabase(db);
      db.exec('PRAGMA foreign_keys = ON');
    } catch (error) {
      db.close();
      throw error instanceof NotADatabaseError
        ? error
        : new NotADatabaseError('The file is not a SQLite database.', { cause: error });
    }
    return new WasmSqliteDb(sqlite3, db);
  }
}

function deserialize(sqlite3: Sqlite3Static, db: Database, bytes: Uint8Array): void {
  const { capi, wasm } = sqlite3;
  const pointer = wasm.allocFromTypedArray(bytes);
  const flags = capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE;
  const rc = capi.sqlite3_deserialize(
    db,
    'main',
    pointer,
    bytes.byteLength,
    bytes.byteLength,
    flags,
  );
  if (rc !== capi.SQLITE_OK) {
    throw new NotADatabaseError(`SQLite refused the file (${capi.sqlite3_js_rc_str(rc)}).`);
  }
}

function assertDatabase(db: Database): void {
  const result = db.selectValue('PRAGMA quick_check');
  if (result !== 'ok') {
    throw new NotADatabaseError(`The database failed its integrity check: ${String(result)}.`);
  }
}

class WasmSqliteDb implements SqliteDb {
  readonly #sqlite3: Sqlite3Static;
  readonly #db: Database;

  constructor(sqlite3: Sqlite3Static, db: Database) {
    this.#sqlite3 = sqlite3;
    this.#db = db;
  }

  select<T>(sql: string, params?: SqlParams): T[] {
    return this.#db.selectObjects(sql, params) as T[];
  }

  run(sql: string, params?: SqlParams): void {
    this.#db.exec(sql, params === undefined ? {} : { bind: params });
  }

  transaction<T>(fn: () => T): T {
    return this.#db.transaction(() => fn());
  }

  export(): Uint8Array {
    return this.#sqlite3.capi.sqlite3_js_db_export(this.#db);
  }

  close(): void {
    this.#db.close();
  }
}
