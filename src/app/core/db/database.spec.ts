import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Mock } from 'vitest';

import { testSqliteLoader } from '../../../testing/sqlite-test-loader';
import { DatabaseService } from './database';
import { DbFile, type OpenedFile, type RestoreResult, SaveFailedError } from './db-file';
import { DB_LOCK, type DbLock } from './db-lock';
import { migrate } from './migrations';
import { SQLITE_LOADER } from './sqlite-loader';
import { SqliteEngine } from './sqlite-engine';

interface FakeFile extends OpenedFile {
  readonly read: Mock<OpenedFile['read']>;
  readonly write: Mock<OpenedFile['write']>;
  readonly remember: Mock<OpenedFile['remember']>;
  readonly forget: Mock<OpenedFile['forget']>;
}

function fakeFile(bytes: Uint8Array, name = 'money-flow.db'): FakeFile {
  return {
    name,
    read: vi.fn<OpenedFile['read']>(async () => bytes),
    write: vi.fn<OpenedFile['write']>(async () => undefined),
    remember: vi.fn<OpenedFile['remember']>(async () => undefined),
    forget: vi.fn<OpenedFile['forget']>(async () => undefined),
  };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('DatabaseService', () => {
  let dbFile: {
    support: Mock<DbFile['support']>;
    restore: Mock<DbFile['restore']>;
    create: Mock<DbFile['create']>;
    pick: Mock<DbFile['pick']>;
    reopen: Mock<DbFile['reopen']>;
  };
  let lock: { acquire: Mock<DbLock['acquire']> };

  async function versionOneBytes(extraSql?: string): Promise<Uint8Array> {
    const db = await TestBed.inject(SqliteEngine).open();
    migrate(db);
    if (extraSql !== undefined) {
      db.run(extraSql);
    }
    const bytes = db.export();
    db.close();
    return bytes;
  }

  beforeEach(() => {
    dbFile = {
      support: vi.fn<DbFile['support']>(() => 'supported'),
      restore: vi.fn<DbFile['restore']>(async (): Promise<RestoreResult> => ({ kind: 'none' })),
      create: vi.fn<DbFile['create']>(),
      pick: vi.fn<DbFile['pick']>(),
      reopen: vi.fn<DbFile['reopen']>(),
    };
    lock = { acquire: vi.fn<DbLock['acquire']>(async () => true) };
    TestBed.configureTestingModule({
      providers: [
        { provide: SQLITE_LOADER, useValue: testSqliteLoader },
        { provide: DbFile, useValue: dbFile },
        { provide: DB_LOCK, useValue: lock },
      ],
    });
  });

  it('opens an existing file and reads its rows', async () => {
    const file = fakeFile(await versionOneBytes());
    dbFile.pick.mockResolvedValueOnce(file);
    const service = TestBed.inject(DatabaseService);

    await service.pick();

    expect(service.state()).toEqual({ kind: 'open', name: 'money-flow.db' });
    expect(service.select('SELECT value FROM app_meta WHERE key = ?', ['created_at'])).toHaveLength(
      1,
    );
    expect(file.write).not.toHaveBeenCalled();
  });

  it('creates a 0-byte file as a new version-1 database and saves it', async () => {
    const file = fakeFile(new Uint8Array(0));
    dbFile.create.mockResolvedValueOnce(file);
    const service = TestBed.inject(DatabaseService);

    await service.create();
    await service.whenSaved();

    expect(file.write).toHaveBeenCalledTimes(1);
    expect(service.select('PRAGMA user_version')).toEqual([{ user_version: 1 }]);
  });

  it('saves the file after a write and bumps the revision', async () => {
    const file = fakeFile(new Uint8Array(0));
    dbFile.create.mockResolvedValueOnce(file);
    const service = TestBed.inject(DatabaseService);
    await service.create();

    await service.run("INSERT INTO app_meta (key, value) VALUES ('note', 'a')");

    expect(file.write).toHaveBeenCalledTimes(2);
    expect(service.revision()).toBe(2);
  });

  it('keeps the data and reports save-failed when the write fails', async () => {
    const file = fakeFile(await versionOneBytes());
    dbFile.pick.mockResolvedValueOnce(file);
    const service = TestBed.inject(DatabaseService);
    await service.pick();
    file.write.mockRejectedValueOnce(new SaveFailedError('disk gone'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await service.run("INSERT INTO app_meta (key, value) VALUES ('note', 'kept')");

    expect(logged).toHaveBeenCalledWith(
      'money-flow: save failed',
      'money-flow.db',
      'SaveFailedError',
    );
    expect(service.state().kind).toBe('save-failed');
    expect(service.select('SELECT value FROM app_meta WHERE key = ?', ['note'])).toEqual([
      { value: 'kept' },
    ]);
  });

  it('re-sends the current bytes on retrySave and returns to open', async () => {
    const file = fakeFile(await versionOneBytes());
    dbFile.pick.mockResolvedValueOnce(file);
    const service = TestBed.inject(DatabaseService);
    await service.pick();
    file.write.mockRejectedValueOnce(new SaveFailedError('disk gone'));
    await service.run("INSERT INTO app_meta (key, value) VALUES ('note', 'kept')");

    await service.retrySave();

    expect(file.write).toHaveBeenCalledTimes(2);
    expect(service.state()).toEqual({ kind: 'open', name: 'money-flow.db' });
  });

  it('does not open a picker while the last save failed', async () => {
    const file = fakeFile(await versionOneBytes());
    dbFile.pick.mockResolvedValueOnce(file);
    const service = TestBed.inject(DatabaseService);
    await service.pick();
    file.write.mockRejectedValueOnce(new SaveFailedError('disk gone'));
    await service.run("INSERT INTO app_meta (key, value) VALUES ('note', 'kept')");

    await service.pick();
    await service.create();

    expect(service.canSwitchFile()).toBe(false);
    expect(dbFile.pick).toHaveBeenCalledTimes(1);
    expect(dbFile.create).not.toHaveBeenCalled();
  });

  it('writes two quick changes in order, one save at a time', async () => {
    const file = fakeFile(await versionOneBytes());
    dbFile.pick.mockResolvedValueOnce(file);
    const service = TestBed.inject(DatabaseService);
    await service.pick();
    const first = deferred();
    let active = 0;
    let maxActive = 0;
    file.write.mockImplementation(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      if (file.write.mock.calls.length === 1) {
        await first.promise;
      }
      active -= 1;
    });

    const runA = service.run("INSERT INTO app_meta (key, value) VALUES ('a', '1')");
    const runB = service.run("INSERT INTO app_meta (key, value) VALUES ('b', '2')");
    first.resolve();
    await Promise.all([runA, runB]);

    expect(maxActive).toBe(1);
    const lastBytes = file.write.mock.calls.at(-1)?.[0];
    const check = await TestBed.inject(SqliteEngine).open(lastBytes);
    expect(check.select("SELECT key FROM app_meta WHERE key IN ('a', 'b') ORDER BY key")).toEqual([
      { key: 'a' },
      { key: 'b' },
    ]);
    check.close();
  });

  it('asks before the tab closes while a save is pending, and not after', async () => {
    const file = fakeFile(await versionOneBytes());
    dbFile.pick.mockResolvedValueOnce(file);
    const service = TestBed.inject(DatabaseService);
    await service.pick();
    const gate = deferred();
    file.write.mockImplementationOnce(() => gate.promise);
    const win = TestBed.inject(DOCUMENT).defaultView;

    const pending = service.run("INSERT INTO app_meta (key, value) VALUES ('a', '1')");
    const during = new Event('beforeunload', { cancelable: true });
    win?.dispatchEvent(during);
    gate.resolve();
    await pending;
    const after = new Event('beforeunload', { cancelable: true });
    win?.dispatchEvent(after);

    expect(during.defaultPrevented).toBe(true);
    expect(after.defaultPrevented).toBe(false);
  });

  it('remembers a file only after it opens', async () => {
    const opened = fakeFile(await versionOneBytes());
    const refused = fakeFile(await versionOneBytes());
    dbFile.pick.mockResolvedValueOnce(refused).mockResolvedValueOnce(opened);
    lock.acquire.mockResolvedValueOnce(false);
    const service = TestBed.inject(DatabaseService);

    await service.pick();
    await service.pick();

    expect(refused.remember).not.toHaveBeenCalled();
    expect(opened.remember).toHaveBeenCalledTimes(1);
  });

  it('forgets a remembered file that no longer exists and names it', async () => {
    const gone = fakeFile(new Uint8Array(0), 'gone.db');
    gone.read.mockRejectedValueOnce(
      new DOMException('A requested file was not found.', 'NotFoundError'),
    );
    dbFile.restore.mockResolvedValueOnce({ kind: 'ready', file: gone });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const service = TestBed.inject(DatabaseService);

    await service.init();

    expect(gone.forget).toHaveBeenCalledTimes(1);
    expect(service.state()).toEqual({
      kind: 'error',
      message: 'gone.db: A requested file was not found.',
    });
  });

  it('logs a failed forget of a missing file and still names the file', async () => {
    const gone = fakeFile(new Uint8Array(0), 'gone.db');
    gone.read.mockRejectedValueOnce(
      new DOMException('A requested file was not found.', 'NotFoundError'),
    );
    gone.forget.mockRejectedValueOnce(new Error('store closed'));
    dbFile.restore.mockResolvedValueOnce({ kind: 'ready', file: gone });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const service = TestBed.inject(DatabaseService);

    await service.init();

    expect(logged).toHaveBeenCalledWith(
      'money-flow: forgetting the file failed',
      'gone.db',
      'Error',
    );
    expect(service.state().kind).toBe('error');
  });

  it('saves a change made to the open file while another file opens', async () => {
    const first = fakeFile(await versionOneBytes(), 'first.db');
    dbFile.pick.mockResolvedValueOnce(first);
    const service = TestBed.inject(DatabaseService);
    await service.pick();
    let grant: (granted: boolean) => void = () => undefined;
    lock.acquire.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        grant = resolve;
      }),
    );
    dbFile.pick.mockResolvedValueOnce(fakeFile(await versionOneBytes(), 'second.db'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const switching = service.pick();
    await vi.waitFor(() => {
      expect(lock.acquire).toHaveBeenCalledTimes(2);
    });
    let finishWrite: () => void = () => undefined;
    first.write.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishWrite = resolve;
      }),
    );
    const change = service.run("INSERT INTO app_meta (key, value) VALUES ('note', 'x')");
    const queued = service.run("INSERT INTO app_meta (key, value) VALUES ('note2', 'y')");
    const engineOpens = vi.spyOn(TestBed.inject(SqliteEngine), 'open');
    grant(true);
    await vi.waitFor(() => {
      expect(engineOpens.mock.settledResults).toHaveLength(1);
    });
    finishWrite();
    await switching;
    await Promise.all([change, queued]);

    expect(logged).not.toHaveBeenCalled();
    expect(first.write).toHaveBeenCalledTimes(2);
    expect(service.state()).toEqual({ kind: 'open', name: 'second.db' });
  });

  it('reports a failed lock request as an error instead of staying in opening', async () => {
    dbFile.pick.mockResolvedValueOnce(fakeFile(await versionOneBytes()));
    lock.acquire.mockRejectedValueOnce(new Error('locks unavailable'));
    const service = TestBed.inject(DatabaseService);

    await service.pick().catch(() => undefined);

    expect(service.state().kind).toBe('error');
  });

  it('blocks file switching while init restores the remembered file', () => {
    dbFile.restore.mockReturnValueOnce(new Promise<RestoreResult>(() => undefined));
    const service = TestBed.inject(DatabaseService);

    void service.init();

    expect(service.canSwitchFile()).toBe(false);
  });

  it('does not open a picked file when the open file got unsaved changes meanwhile', async () => {
    const first = fakeFile(await versionOneBytes(), 'first.db');
    first.write.mockReturnValue(new Promise<void>(() => undefined));
    dbFile.restore.mockResolvedValueOnce({ kind: 'ready', file: first });
    const second = fakeFile(await versionOneBytes(), 'second.db');
    let choose: (file: OpenedFile) => void = () => undefined;
    dbFile.pick.mockReturnValueOnce(
      new Promise<OpenedFile>((resolve) => {
        choose = resolve;
      }),
    );
    const service = TestBed.inject(DatabaseService);
    await service.init();

    const picking = service.pick();
    void service.run("INSERT INTO app_meta (key, value) VALUES ('note', 'x')");
    choose(second);
    await picking;

    expect(second.read).not.toHaveBeenCalled();
    expect(service.state()).toEqual({ kind: 'open', name: 'first.db' });
  });

  it('reports locked-elsewhere and reads nothing when the lock is taken', async () => {
    const file = fakeFile(await versionOneBytes());
    dbFile.pick.mockResolvedValueOnce(file);
    lock.acquire.mockResolvedValueOnce(false);
    const service = TestBed.inject(DatabaseService);

    await service.pick();

    expect(service.state().kind).toBe('locked-elsewhere');
    expect(file.read).not.toHaveBeenCalled();
  });

  it('reads the file only after the lock is granted', async () => {
    const file = fakeFile(await versionOneBytes());
    dbFile.pick.mockResolvedValueOnce(file);
    const service = TestBed.inject(DatabaseService);

    await service.pick();

    expect(lock.acquire.mock.invocationCallOrder[0]).toBeLessThan(
      file.read.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('does not write a foreign database', async () => {
    const db = await TestBed.inject(SqliteEngine).open();
    db.run('CREATE TABLE someone_else (id INTEGER PRIMARY KEY)');
    const file = fakeFile(db.export(), 'other.sqlite');
    db.close();
    dbFile.pick.mockResolvedValueOnce(file);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const service = TestBed.inject(DatabaseService);

    await service.pick();

    expect(logged).toHaveBeenCalledWith(
      'money-flow: open failed',
      'other.sqlite',
      'ForeignDatabaseError',
    );
    expect(service.state()).toEqual({
      kind: 'error',
      message: 'other.sqlite: The file holds tables from another program.',
    });
    expect(file.write).not.toHaveBeenCalled();
  });

  it('names the file when it is not a SQLite database', async () => {
    const text = new TextEncoder().encode('plain text, not a database '.repeat(40));
    dbFile.pick.mockResolvedValueOnce(fakeFile(text, 'notes.txt'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const service = TestBed.inject(DatabaseService);

    await service.pick();

    expect(service.state()).toEqual({
      kind: 'error',
      message: 'notes.txt: The file is not a SQLite database.',
    });
  });

  it('keeps the state when the user cancels the picker', async () => {
    dbFile.pick.mockResolvedValueOnce(undefined);
    const service = TestBed.inject(DatabaseService);

    await service.pick();

    expect(service.state()).toEqual({ kind: 'no-file' });
  });

  it('starts as unsupported in a browser without file access', async () => {
    dbFile.support.mockReturnValue('unsupported');
    const service = TestBed.inject(DatabaseService);

    await service.init();

    expect(service.state()).toEqual({ kind: 'unsupported' });
  });

  it('starts as needs-permission for a remembered file that needs a click', async () => {
    dbFile.restore.mockResolvedValueOnce({ kind: 'needs-permission', name: 'money-flow.db' });
    const service = TestBed.inject(DatabaseService);

    await service.init();

    expect(service.state()).toEqual({ kind: 'needs-permission', name: 'money-flow.db' });
  });
});
