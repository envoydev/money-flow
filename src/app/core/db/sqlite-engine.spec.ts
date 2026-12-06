import { TestBed } from '@angular/core/testing';

import { testSqliteLoader } from '../../../testing/sqlite-test-loader';
import { SQLITE_LOADER } from './sqlite-loader';
import { NotADatabaseError, SqliteEngine } from './sqlite-engine';

describe('SqliteEngine', () => {
  let engine: SqliteEngine;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [{ provide: SQLITE_LOADER, useValue: testSqliteLoader }],
    });
    engine = TestBed.inject(SqliteEngine);
  });

  it('loads the engine again after a failed load', async () => {
    const loader = vi.fn(testSqliteLoader);
    loader.mockRejectedValueOnce(new Error('chunk failed'));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: SQLITE_LOADER, useValue: loader }] });
    const retried = TestBed.inject(SqliteEngine);

    await expect(retried.open()).rejects.toThrow('chunk failed');
    const db = await retried.open();

    expect(db.select('SELECT 1 AS one')).toEqual([{ one: 1 }]);
    db.close();
  });

  it('round-trips a row through export and reopen', async () => {
    const db = await engine.open();
    db.run('CREATE TABLE item (id INTEGER PRIMARY KEY, name TEXT NOT NULL) STRICT');
    db.run('INSERT INTO item (id, name) VALUES (?, ?)', [1, 'a']);
    const bytes = db.export();
    db.close();

    const reopened = await engine.open(bytes);
    const rows = reopened.select<{ id: number; name: string }>('SELECT id, name FROM item');
    reopened.close();

    expect(rows).toEqual([{ id: 1, name: 'a' }]);
  });

  it('opens a 0-byte buffer as an empty database', async () => {
    const db = await engine.open(new Uint8Array(0));
    const tables = db.select('SELECT name FROM sqlite_schema', []);
    db.close();

    expect(tables).toEqual([]);
  });

  it('rejects bytes that are not a SQLite database', async () => {
    const bytes = new TextEncoder().encode('this is not a database, only some text '.repeat(40));

    await expect(engine.open(bytes)).rejects.toThrow(NotADatabaseError);
  });

  it('turns foreign key enforcement on', async () => {
    const db = await engine.open();
    const [row] = db.select<{ foreign_keys: number }>('PRAGMA foreign_keys');
    db.close();

    expect(row?.foreign_keys).toBe(1);
  });
});
