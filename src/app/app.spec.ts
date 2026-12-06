import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Mock } from 'vitest';

import { testSqliteLoader } from '../testing/sqlite-test-loader';
import { App } from './app';
import { appConfig } from './app.config';
import { DatabaseService } from './core/db/database';
import { DbFile, type OpenedFile, type RestoreResult, SaveFailedError } from './core/db/db-file';
import { DB_LOCK } from './core/db/db-lock';
import { migrate } from './core/db/migrations';
import { SQLITE_LOADER } from './core/db/sqlite-loader';
import { SqliteEngine } from './core/db/sqlite-engine';
import { MetaRepository } from './core/repositories/meta-repository';

function buttonNamed(host: HTMLElement, name: string): HTMLButtonElement | undefined {
  return Array.from(host.querySelectorAll('button')).find(
    (button) => button.textContent.trim() === name,
  );
}

describe('App', () => {
  it('boots from the real appConfig', async () => {
    TestBed.configureTestingModule({ providers: appConfig.providers, imports: [App] });

    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();

    expect(TestBed.inject(SQLITE_LOADER)).toBeTruthy();
    expect(TestBed.inject(DB_LOCK)).toBeTruthy();
    expect(TestBed.inject(DatabaseService).state().kind).toBe('unsupported');
  });

  describe('with a fake file system', () => {
    let dbFile: {
      support: Mock<DbFile['support']>;
      restore: Mock<DbFile['restore']>;
      pick: Mock<DbFile['pick']>;
      create: Mock<DbFile['create']>;
      reopen: Mock<DbFile['reopen']>;
    };

    async function versionOneFile(): Promise<OpenedFile & { write: Mock<OpenedFile['write']> }> {
      const db = await TestBed.inject(SqliteEngine).open();
      migrate(db);
      const bytes = db.export();
      db.close();
      return {
        name: 'money-flow.db',
        read: async () => bytes,
        remember: async () => undefined,
        forget: async () => undefined,
        write: vi.fn<OpenedFile['write']>(async () => undefined),
      };
    }

    beforeEach(() => {
      dbFile = {
        support: vi.fn<DbFile['support']>(() => 'supported'),
        restore: vi.fn<DbFile['restore']>(async (): Promise<RestoreResult> => ({ kind: 'none' })),
        pick: vi.fn<DbFile['pick']>(),
        create: vi.fn<DbFile['create']>(),
        reopen: vi.fn<DbFile['reopen']>(),
      };
      TestBed.configureTestingModule({
        imports: [App],
        providers: [
          provideRouter([]),
          { provide: SQLITE_LOADER, useValue: testSqliteLoader },
          { provide: DbFile, useValue: dbFile },
          { provide: DB_LOCK, useValue: { acquire: async () => true } },
        ],
      });
    });

    it('shows Create and Open when no file is open', async () => {
      const fixture = TestBed.createComponent(App);
      await fixture.whenStable();
      const host = fixture.nativeElement as HTMLElement;

      expect(buttonNamed(host, 'Create database')).toBeDefined();
      expect(buttonNamed(host, 'Open database')).toBeDefined();
    });

    it('shows Use Chrome or Edge when the browser has no file access', async () => {
      dbFile.support.mockReturnValue('unsupported');
      await TestBed.inject(DatabaseService).init();
      const fixture = TestBed.createComponent(App);
      await fixture.whenStable();
      const host = fixture.nativeElement as HTMLElement;

      expect(host.textContent).toContain('Use Chrome or Edge');
      expect(buttonNamed(host, 'Open database')).toBeUndefined();
    });

    it('shows Reopen for a stored file that needs permission', async () => {
      dbFile.restore.mockResolvedValueOnce({ kind: 'needs-permission', name: 'money-flow.db' });
      await TestBed.inject(DatabaseService).init();
      const fixture = TestBed.createComponent(App);
      await fixture.whenStable();

      expect(
        buttonNamed(fixture.nativeElement as HTMLElement, 'Reopen money-flow.db'),
      ).toBeDefined();
    });

    it('records the open time after the user opens a file', async () => {
      const file = await versionOneFile();
      dbFile.pick.mockResolvedValueOnce(file);
      const fixture = TestBed.createComponent(App);
      await fixture.whenStable();

      buttonNamed(fixture.nativeElement as HTMLElement, 'Open database')?.click();
      await vi.waitFor(() => {
        expect(TestBed.inject(MetaRepository).info()?.lastOpenedAt).toBeDefined();
      });
      await TestBed.inject(DatabaseService).whenSaved();

      expect(file.write).toHaveBeenCalledTimes(1);
    });

    it('logs a failed open-time record instead of leaving it unhandled', async () => {
      const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(TestBed.inject(MetaRepository), 'recordOpened').mockRejectedValue(
        new Error('no table'),
      );
      dbFile.pick.mockResolvedValueOnce(await versionOneFile());
      const fixture = TestBed.createComponent(App);
      await fixture.whenStable();

      buttonNamed(fixture.nativeElement as HTMLElement, 'Open database')?.click();

      await vi.waitFor(() => {
        expect(failed).toHaveBeenCalledWith('money-flow: recording the open time failed', 'Error');
      });
      failed.mockRestore();
    });

    it('disables Open and offers Retry save while the last save failed', async () => {
      const file = await versionOneFile();
      file.write.mockRejectedValue(new SaveFailedError('disk gone'));
      dbFile.pick.mockResolvedValueOnce(file);
      const fixture = TestBed.createComponent(App);
      await fixture.whenStable();

      buttonNamed(fixture.nativeElement as HTMLElement, 'Open database')?.click();
      await vi.waitFor(() => {
        expect(TestBed.inject(DatabaseService).state().kind).toBe('save-failed');
      });
      await fixture.whenStable();
      const host = fixture.nativeElement as HTMLElement;

      expect(buttonNamed(host, 'Open database')?.disabled).toBe(true);
      expect(buttonNamed(host, 'Retry save')).toBeDefined();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('changes are not saved');
    });
  });
});
