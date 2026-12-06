import { TestBed } from '@angular/core/testing';

import { testSqliteLoader } from '../../../testing/sqlite-test-loader';
import { ForeignDatabaseError, migrate, type Migration, SchemaTooNewError } from './migrations';
import { SQLITE_LOADER } from './sqlite-loader';
import { type SqliteDb, SqliteEngine } from './sqlite-engine';

function userVersionOf(db: SqliteDb): number {
  const [row] = db.select<{ user_version: number }>('PRAGMA user_version');
  return row?.user_version ?? -1;
}

function tableNames(db: SqliteDb): string[] {
  return db
    .select<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
    .map((row) => row.name);
}

describe('migrate', () => {
  let db: SqliteDb;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [{ provide: SQLITE_LOADER, useValue: testSqliteLoader }],
    });
    db = await TestBed.inject(SqliteEngine).open();
  });

  afterEach(() => {
    db.close();
  });

  it('migrates an empty database to version 1 with an app_meta table', () => {
    const result = migrate(db);

    expect(result).toEqual({ from: 0, to: 1 });
    expect(userVersionOf(db)).toBe(1);
    const [createdAt] = db.select<{ value: string }>('SELECT value FROM app_meta WHERE key = ?', [
      'created_at',
    ]);
    expect(createdAt?.value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('rolls back every step when a migration fails', () => {
    const migrations: readonly Migration[] = [
      {
        version: 1,
        up: (target) => target.run('CREATE TABLE first_step (id INTEGER PRIMARY KEY) STRICT'),
      },
      {
        version: 2,
        up: () => {
          throw new Error('migration 2 failed');
        },
      },
    ];

    expect(() => migrate(db, migrations)).toThrow('migration 2 failed');
    expect(userVersionOf(db)).toBe(0);
    expect(tableNames(db)).toEqual([]);
  });

  it('refuses a database newer than the app', () => {
    db.run('PRAGMA user_version = 5');

    expect(() => migrate(db)).toThrow(SchemaTooNewError);
    expect(userVersionOf(db)).toBe(5);
  });

  it('refuses a version-0 database that already has tables', () => {
    db.run('CREATE TABLE someone_else (id INTEGER PRIMARY KEY)');

    expect(() => migrate(db)).toThrow(ForeignDatabaseError);
    expect(userVersionOf(db)).toBe(0);
    expect(tableNames(db)).toEqual(['someone_else']);
  });

  it('refuses a version-1 database without an app_meta table', () => {
    db.run('CREATE TABLE someone_else (id INTEGER PRIMARY KEY)');
    db.run('PRAGMA user_version = 1');

    expect(() => migrate(db)).toThrow(ForeignDatabaseError);
  });

  it('refuses a version-0 database whose only table name starts with sqlite', () => {
    db.run('CREATE TABLE sqlitex (id INTEGER PRIMARY KEY)');

    expect(() => migrate(db)).toThrow(ForeignDatabaseError);
  });

  it('applies an unsorted migration list in version order', () => {
    const migrations: Migration[] = [
      { version: 2, up: (target) => target.run('CREATE TABLE second (id INTEGER PRIMARY KEY)') },
      { version: 1, up: (target) => target.run('CREATE TABLE app_meta (key TEXT PRIMARY KEY)') },
    ];

    expect(migrate(db, migrations)).toEqual({ from: 0, to: 2 });
  });

  it('does nothing when the database is already at the latest version', () => {
    migrate(db);

    const second = migrate(db);

    expect(second).toEqual({ from: 1, to: 1 });
    expect(db.select('SELECT key FROM app_meta')).toHaveLength(1);
  });
});
