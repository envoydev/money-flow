import { TestBed } from '@angular/core/testing';

import { testSqliteLoader } from '../../../testing/sqlite-test-loader';
import { DatabaseService } from '../../core/db/database';
import { DbFile, type OpenedFile } from '../../core/db/db-file';
import { DB_LOCK } from '../../core/db/db-lock';
import { SQLITE_LOADER } from '../../core/db/sqlite-loader';
import { MetaRepository } from '../../core/repositories/meta-repository';
import { DatabasePage } from './database-page';

function detailRows(host: HTMLElement): Record<string, string> {
  const rows: Record<string, string> = {};
  for (const term of Array.from(host.querySelectorAll('dt'))) {
    const detail = term.nextElementSibling;
    rows[term.textContent.trim()] =
      detail?.querySelector('time')?.getAttribute('datetime') ?? detail?.textContent.trim() ?? '';
  }
  return rows;
}

describe('DatabasePage', () => {
  beforeEach(() => {
    const file: OpenedFile = {
      name: 'money-flow.db',
      read: async () => new Uint8Array(0),
      remember: async () => undefined,
      forget: async () => undefined,
      write: async () => undefined,
    };
    TestBed.configureTestingModule({
      imports: [DatabasePage],
      providers: [
        { provide: SQLITE_LOADER, useValue: testSqliteLoader },
        { provide: DbFile, useValue: { create: async () => file } },
        { provide: DB_LOCK, useValue: { acquire: async () => true } },
      ],
    });
  });

  it('shows the file name and schema version of the open database', async () => {
    await TestBed.inject(DatabaseService).create();
    const fixture = TestBed.createComponent(DatabasePage);
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;

    expect(host.querySelector('h2')?.textContent).toContain('money-flow.db');
    expect(detailRows(host)['Schema version']).toBe('1');
    expect(detailRows(host)['Last opened']).toBe('Not recorded yet');
  });

  it('shows the new last-opened time after recordOpened', async () => {
    await TestBed.inject(DatabaseService).create();
    const fixture = TestBed.createComponent(DatabasePage);
    await fixture.whenStable();

    await TestBed.inject(MetaRepository).recordOpened('2026-12-06T10:00:00.000Z');
    await fixture.whenStable();

    expect(detailRows(fixture.nativeElement as HTMLElement)['Last opened']).toBe(
      '2026-12-06T10:00:00.000Z',
    );
  });

  it('shows nothing when no database is open', async () => {
    const fixture = TestBed.createComponent(DatabasePage);
    await fixture.whenStable();

    expect((fixture.nativeElement as HTMLElement).querySelector('dl')).toBeNull();
  });
});
