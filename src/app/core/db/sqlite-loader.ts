import { InjectionToken } from '@angular/core';
import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';

export type SqliteLoader = () => Promise<Sqlite3Static>;

export interface SqliteInitOptions {
  readonly locateFile?: (file: string) => string;
  readonly wasmBinary?: Uint8Array;
}

type SqliteInit = (options: SqliteInitOptions) => Promise<Sqlite3Static>;

export async function initSqlite(options: SqliteInitOptions): Promise<Sqlite3Static> {
  const sqliteModule = await import('@sqlite.org/sqlite-wasm');
  // The package types omit the init options on purpose (sqlite/sqlite-wasm#129); the runtime reads them.
  const init = sqliteModule.default as unknown as SqliteInit;
  return init(options);
}

export const browserSqliteLoader: SqliteLoader = () =>
  initSqlite({ locateFile: (file) => new URL(file, document.baseURI).href });

export const SQLITE_LOADER = new InjectionToken<SqliteLoader>('SQLITE_LOADER');
