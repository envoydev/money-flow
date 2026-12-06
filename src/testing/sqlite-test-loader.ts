import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { initSqlite, type SqliteLoader } from '../app/core/db/sqlite-loader';

const wasmPath = resolve(process.cwd(), 'node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm');

export const testSqliteLoader: SqliteLoader = () =>
  initSqlite({ wasmBinary: new Uint8Array(readFileSync(wasmPath)) });
