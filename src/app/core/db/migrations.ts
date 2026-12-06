import type { SqliteDb } from './sqlite-engine';

export interface Migration {
  readonly version: number;
  readonly up: (db: SqliteDb) => void;
}

export interface MigrationResult {
  readonly from: number;
  readonly to: number;
}

export class SchemaTooNewError extends Error {
  override readonly name = 'SchemaTooNewError';
}

export class ForeignDatabaseError extends Error {
  override readonly name = 'ForeignDatabaseError';
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    up: (db) => {
      db.run('CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT');
      db.run(
        "INSERT INTO app_meta (key, value) VALUES ('created_at', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
      );
    },
  },
];

export function migrate(
  db: SqliteDb,
  migrations: readonly Migration[] = MIGRATIONS,
): MigrationResult {
  const from = userVersion(db);
  const latest = Math.max(0, ...migrations.map((migration) => migration.version));
  if (from > latest) {
    throw new SchemaTooNewError(
      `The file uses schema version ${String(from)}, and this app knows only up to ${String(latest)}.`,
    );
  }
  if (from === 0 ? hasUserTables(db) : !hasTable(db, 'app_meta')) {
    throw new ForeignDatabaseError('The file holds tables from another program.');
  }

  const pending = migrations
    .filter((migration) => migration.version > from)
    .sort((a, b) => a.version - b.version);
  if (pending.length === 0) {
    return { from, to: from };
  }

  db.transaction(() => {
    for (const migration of pending) {
      if (!Number.isSafeInteger(migration.version) || migration.version < 1) {
        throw new RangeError(`Invalid migration version: ${String(migration.version)}.`);
      }
      migration.up(db);
      db.run(`PRAGMA user_version = ${String(migration.version)}`);
    }
  });
  return { from, to: userVersion(db) };
}

function userVersion(db: SqliteDb): number {
  const [row] = db.select<{ user_version: number }>('PRAGMA user_version');
  return row?.user_version ?? 0;
}

function hasUserTables(db: SqliteDb): boolean {
  const rows = db.select<{ found: number }>(
    "SELECT 1 AS found FROM sqlite_schema WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' LIMIT 1",
  );
  return rows.length > 0;
}

function hasTable(db: SqliteDb, name: string): boolean {
  const rows = db.select<{ found: number }>(
    "SELECT 1 AS found FROM sqlite_schema WHERE type = 'table' AND name = ? LIMIT 1",
    [name],
  );
  return rows.length > 0;
}
