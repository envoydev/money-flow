import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { PeriodCheck, PeriodList } from '../../core/api/api-types';
import { aPeriod } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { CheckPage } from './check-page';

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

describe('CheckPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => root().textContent.replace(/\s+/g, ' ');

  async function answer(url: string, body: unknown): Promise<void> {
    const request = await vi.waitFor(() => {
      TestBed.tick();
      return http.expectOne((req) => req.urlWithParams === url);
    });
    request.flush(body as object);
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'check', component: CheckPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/check', CheckPage);
    await answer('/api/periods?today=2026-12-07', LIST);
    await answer('/api/periods/2026-11-16/check', CHECK);
    await harness.fixture.whenStable();
    TestBed.tick();
    harness.fixture.detectChanges();
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('opens the current period and counts the matching totals per workbook', () => {
    expect(text()).toContain('November 2026');
    expect(text()).toContain('ZZ-november.xlsx');
    expect(text()).toContain('40 of 42 totals match');
    expect(text()).toContain('moved to the period of their date: 4');
    expect(text()).toContain('changed in the app on purpose: 6');
  });

  it('shows a failing total with its values, its difference and the cells left out', () => {
    const row = root().querySelector('tbody tr')?.textContent.replace(/\s+/g, ' ') ?? '';
    expect(row).toContain('ZZ-sheet');
    expect(row).toContain('D20');
    expect(row).toContain('100');
    expect(row).toContain('95');
    expect(row).toContain('-5');
    expect(row).toContain('2');
  });

  it('links the cells to settle with their count', () => {
    const link = root().querySelector<HTMLAnchorElement>('a.settle');
    expect(link?.textContent.trim()).toBe('3 cells to settle');
    expect(link?.getAttribute('href')).toBe('/unsettled');
  });

  it('shows each workbook as a card with the failing totals in a data table', () => {
    expect(root().querySelector('section.file.card .table-box > table.data-table')).not.toBeNull();
  });

  it('switches to Ukrainian in place', () => {
    TestBed.inject(I18n).setLang('uk');
    TestBed.tick();
    harness.fixture.detectChanges();

    expect(root().querySelector('a.settle')?.textContent.trim()).toBe('Клітинок до опрацювання: 3');
    expectNoEnglish(root(), ['ZZ-november.xlsx', 'ZZ-sheet']);
  });
});
