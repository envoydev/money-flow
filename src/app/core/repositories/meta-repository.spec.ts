import { TestBed } from '@angular/core/testing';

import { testSqliteLoader } from '../../../testing/sqlite-test-loader';
import { DatabaseService } from '../db/database';
import { DbFile, type OpenedFile } from '../db/db-file';
import { DB_LOCK } from '../db/db-lock';
import { SQLITE_LOADER } from '../db/sqlite-loader';
import { MetaRepository } from './meta-repository';

describe('MetaRepository', () => {
  beforeEach(async () => {
    const file: OpenedFile = {
      name: 'money-flow.db',
      read: async () => new Uint8Array(0),
      remember: async () => undefined,
      forget: async () => undefined,
      write: async () => undefined,
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: SQLITE_LOADER, useValue: testSqliteLoader },
        { provide: DbFile, useValue: { create: async () => file } },
        { provide: DB_LOCK, useValue: { acquire: async () => true } },
      ],
    });
    await TestBed.inject(DatabaseService).create();
  });

  it('records the open time and reads it back', async () => {
    const repo = TestBed.inject(MetaRepository);

    await repo.recordOpened('2026-12-06T10:00:00.000Z');

    expect(repo.info()?.lastOpenedAt).toBe('2026-12-06T10:00:00.000Z');
  });

  it('replaces the open time on the next open', async () => {
    const repo = TestBed.inject(MetaRepository);
    await repo.recordOpened('2026-12-06T10:00:00.000Z');

    await repo.recordOpened('2026-12-07T08:30:00.000Z');

    expect(repo.info()?.lastOpenedAt).toBe('2026-12-07T08:30:00.000Z');
  });

  it('returns undefined lastOpenedAt for a new database', () => {
    const info = TestBed.inject(MetaRepository).info();

    expect(info?.schemaVersion).toBe(1);
    expect(info?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(info?.lastOpenedAt).toBeUndefined();
  });
});
