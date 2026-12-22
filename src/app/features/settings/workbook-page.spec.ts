import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { PeriodCheck, PeriodList } from '../../core/api/api-types';
import { aPeriod } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { RecordsChanged } from '../../core/records-changed';
import { WorkbookPage } from './workbook-page';

const LIST: PeriodList = {
  periods: [aPeriod({ start: '2026-11-16', end: '2026-12-15' })],
  current: { start: '2026-11-16', end: '2026-12-15' },
};

const CHECK: PeriodCheck = {
  files: [
    {
      file: 'ZZ-november.xlsx',
      totals: { pass: 40, fail: 1, unverifiable: 1 },
      failing: [
        {
          sheet: 'ZZ-sheet',
          cell: 'D20',
          cached: '100',
          expected: '95',
          difference: '-5',
          leftOut: 2,
          reason: 'mismatch',
        },
      ],
      openCells: 3,
      movedLate: 4,
    },
  ],
  changedInApp: 6,
};

const CHECK_URL = '/api/periods/2026-11-16/check';

describe('WorkbookPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => root().textContent.replace(/\s+/g, ' ');

  async function answer(url: string, body: unknown): Promise<void> {
    const requests = await vi.waitFor(() => {
      TestBed.tick();
      const found = http.match((req) => req.method === 'GET' && req.urlWithParams === url);
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    for (const request of requests) request.flush(body as object);
  }

  async function settle(): Promise<void> {
    await harness.fixture.whenStable();
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  async function open(check: PeriodCheck = CHECK): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/settings/workbook', WorkbookPage);
    await answer('/api/periods?today=2026-12-07', LIST);
    await answer(CHECK_URL, check);
    await settle();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'settings/workbook', component: WorkbookPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('opens the current period and counts the matching totals per workbook', async () => {
    await open();

    expect(text()).toContain('16 Nov');
    expect(text()).toContain('ZZ-november.xlsx');
    expect(text()).toContain('40 of 42 totals match');
    expect(text()).toContain('moved to the period of their date: 4');
    expect(text()).toContain('changed in the app on purpose: 6');
  });

  it('links back to Settings', async () => {
    await open();

    const back = root().querySelector<HTMLAnchorElement>('app-back-link a');
    expect(back?.getAttribute('href')).toBe('/settings');
    expect(back?.textContent.trim()).toBe('Back to Settings');
  });

  it('says in one sentence what the page is for', async () => {
    await open();

    expect(root().querySelector('.intro')?.textContent.trim()).toBe(
      'See whether the totals in your workbooks match what the app adds up for this period.',
    );
  });

  it('shows a failing total with its values, its difference and the cells left out', async () => {
    await open();

    const row = root().querySelector('tbody tr')?.textContent.replace(/\s+/g, ' ') ?? '';
    expect(row).toContain('ZZ-sheet');
    expect(row).toContain('D20');
    expect(row).toContain('100');
    expect(row).toContain('95');
    expect(row).toContain('-5');
    expect(row).toContain('2');
  });

  it('links the cells to settle with their count to the cells page', async () => {
    await open();

    const link = root().querySelector<HTMLAnchorElement>('a.settle');
    expect(link?.textContent.trim()).toBe('3 cells to settle');
    expect(link?.getAttribute('href')).toBe('/settings/cells');
  });

  it('shows each workbook as a card with the failing totals in a data table', async () => {
    await open();

    expect(root().querySelector('section.file.card .table-box > table.data-table')).not.toBeNull();
  });

  it('explains an empty check in one sentence with one button that checks again', async () => {
    await open({ files: [], changedInApp: 0 });

    expect(text()).toContain('No workbook belongs to this period, so there is nothing to compare.');
    const buttons = root().querySelectorAll<HTMLButtonElement>('app-empty-state button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent.trim()).toBe('Check again');

    buttons[0]?.click();
    await answer(CHECK_URL, CHECK);
    await settle();
    expect(text()).toContain('ZZ-november.xlsx');
  });

  it('switches to Ukrainian in place', async () => {
    await open();
    TestBed.inject(I18n).setLang('uk');
    TestBed.tick();
    harness.fixture.detectChanges();

    expect(root().querySelector('a.settle')?.textContent.trim()).toBe('Клітинок до опрацювання: 3');
    expect(root().querySelector('app-back-link a')?.textContent.trim()).toBe(
      'Назад до налаштувань',
    );
    expectNoEnglish(root(), ['ZZ-november.xlsx', 'ZZ-sheet']);
  });

  it('checks again after a record is saved elsewhere', async () => {
    await open();
    TestBed.inject(RecordsChanged).notify();

    await answer('/api/periods?today=2026-12-07', LIST);
    await answer(CHECK_URL, { ...CHECK, changedInApp: 7 });
    await settle();

    expect(text()).toContain('7');
  });
});
