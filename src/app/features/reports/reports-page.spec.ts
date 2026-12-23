import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  CURRENCIES,
  aCategory,
  aLabel,
  aPeriod,
  aRecord,
  aTotal,
} from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { problemMessage, problemText } from '../../core/api/api-error';
import type { Category, YearTotals } from '../../core/api/api-types';
import { I18n } from '../../core/i18n/i18n';
import { RecordsChanged } from '../../core/records-changed';
import { ReportsPage } from './reports-page';

const YEAR: YearTotals = {
  year: 2026,
  months: [
    {
      month: '2026-03',
      totals: [
        aTotal({ currency: 'UAH', incomeMinor: 100000, spendMinor: 25000 }),
        aTotal({ currency: 'JPY', incomeMinor: 0, spendMinor: 700 }),
      ],
    },
    { month: '2026-05', totals: [aTotal({ currency: 'UAH', incomeMinor: 0, spendMinor: 5000 })] },
  ],
  totals: [
    aTotal({ currency: 'JPY', incomeMinor: 0, spendMinor: 700 }),
    aTotal({ currency: 'UAH', incomeMinor: 100000, spendMinor: 30000 }),
  ],
};

const LABELS = {
  items: [
    {
      label: 'ZZ-trip',
      count: 2,
      currency: 'UAH',
      incomeMinor: 3000,
      spendMinor: 12000,
      savedMinor: 0,
      takenMinor: 0,
      setAsideMinor: 0,
      carriedMinor: 0,
      plannedMinor: 0,
    },
  ],
};

describe('ReportsPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const getOne = (url: string) =>
    http.expectOne((req) => req.method === 'GET' && req.urlWithParams === url);
  const press = (name: RegExp): HTMLButtonElement => {
    const found = Array.from(root().querySelectorAll('button')).find((b) =>
      name.test(b.textContent),
    );
    if (!found) throw new Error(`no button matching ${name}`);
    return found;
  };
  const tableRows = (): string[] =>
    [...root().querySelectorAll('table.data-table tbody tr')].map((row) =>
      [...row.children]
        .map((cell) => cell.textContent.trim())
        .join(' ')
        .replace(/\s+/g, ' '),
    );

  async function settle(): Promise<void> {
    await harness.fixture.whenStable();
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  const SERVER_ERROR = { status: 500, statusText: 'Server Error' };
  const alertText = (): string =>
    [...root().querySelectorAll('[role="alert"]')].map((a) => a.textContent).join(' ');

  function flushLists(
    categories = [aCategory('daily', 'sheet'), aCategory('mandatory', 'sheet')],
    failing: readonly string[] = [],
  ): void {
    for (const url of failing) {
      http.match((req) => req.url === url).forEach((r) => r.flush({}, SERVER_ERROR));
    }
    http.match('/api/currencies').forEach((r) => r.flush({ items: CURRENCIES }));
    http
      .match((req) => req.url === '/api/periods')
      .forEach((r) =>
        r.flush({
          periods: [aPeriod({ start: '2026-03-16', end: '2026-04-15' })],
          current: { start: '2027-01-16', end: '2027-02-15' },
        }),
      );
    http.match('/api/names').forEach((r) => r.flush({ categories, labels: [] }));
  }

  async function open(
    url: string,
    year = '2026',
    body: YearTotals = YEAR,
    categories?: Category[],
    failing?: readonly string[],
  ): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, ReportsPage);
    TestBed.tick();
    flushLists(categories, failing);
    getOne(`/api/totals?year=${year}`).flush(body);
    await settle();
  }

  async function openEmptyYearWithFailedSearch(): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/reports?year=2027', ReportsPage);
    TestBed.tick();
    flushLists([]);
    getOne('/api/totals?year=2027').flush({ year: 2027, months: [], totals: [] });
    await vi.waitFor(() => {
      TestBed.tick();
      getOne('/api/records?limit=1').flush({}, SERVER_ERROR);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2027, 1, 3, 12, 0));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'reports', component: ReportsPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('draws twelve in and out pairs for the main currency', async () => {
    await open('/reports?year=2026');

    const groups = root().querySelectorAll('app-bar-chart .group');
    expect(groups.length).toBe(12);
    expect(groups[2]?.getAttribute('aria-label')?.replace(/\s/g, ' ')).toContain('1 000.00 UAH');
  });

  it('switches the currency and never mixes two on one chart', async () => {
    await open('/reports?year=2026');
    press(/JPY/).click();
    await settle();

    const groups = root().querySelectorAll('app-bar-chart .group');
    expect(groups[2]?.getAttribute('aria-label')).toContain('700 JPY');
    expect(groups[2]?.getAttribute('aria-label')).not.toContain('UAH');
  });

  it('shows the year totals of the chosen currency, as the API gives them', async () => {
    await open('/reports?year=2026');

    const totals = root().querySelector('.year-totals')?.textContent.replace(/\s+/g, ' ');
    expect(totals).toContain('1 000.00 UAH');
    expect(totals).toContain('300.00 UAH');
    expect(totals).toContain('700.00 UAH');
  });

  it('lists each month with a link to its transactions', async () => {
    await open('/reports?year=2026');

    expect(tableRows()).toHaveLength(12);
    expect(tableRows()[2]).toBe('March 2026 1 000.00 UAH 250.00 UAH 750.00 UAH');
    expect(tableRows()[0]).toBe('January 2026 0.00 UAH 0.00 UAH 0.00 UAH');
    const link = [...root().querySelectorAll('a')].find((a) => a.textContent.includes('March'));
    expect(link?.getAttribute('href')).toBe('/transactions?month=2026-03');
  });

  it('links the previous and next year', async () => {
    await open('/reports?year=2026');
    const hrefs = [...root().querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/reports?year=2025');
    expect(hrefs).toContain('/reports?year=2027');
  });

  it('does not offer a year after the current one', async () => {
    await open('/reports?year=2027', '2027', { ...YEAR, year: 2027 });
    const next = [...root().querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === 'Next year',
    );
    expect(next?.disabled).toBe(true);
  });

  it('moves the keyboard to the title when Next year leaves the page with its last step', async () => {
    await open('/reports?year=2026');
    const next = root().querySelector<HTMLAnchorElement>('.years a[aria-label="Next year"]')!;
    next.focus();
    next.click();
    await vi.waitFor(() => {
      TestBed.tick();
      getOne('/api/totals?year=2027').flush({ ...YEAR, year: 2027 });
    });
    await settle();

    expect(next.isConnected).toBe(false);
    expect(document.activeElement).toBe(root().querySelector('h1'));
  });

  it('moves the keyboard to the title when the link to the last year leaves the page', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/reports?year=2027', ReportsPage);
    TestBed.tick();
    flushLists([]);
    getOne('/api/totals?year=2027').flush({ year: 2027, months: [], totals: [] });
    await vi.waitFor(() => {
      TestBed.tick();
      getOne('/api/records?limit=1').flush({
        items: [aRecord({ id: 1, periodStart: '2026-03-16' })],
        nextCursor: null,
      });
    });
    await settle();
    const link = root().querySelector<HTMLAnchorElement>('app-empty-state a')!;
    link.focus();
    link.click();
    await vi.waitFor(() => {
      TestBed.tick();
      getOne('/api/totals?year=2026').flush(YEAR);
    });
    await settle();

    expect(document.activeElement).toBe(root().querySelector('h1'));
  });

  it('tells two categories of the same name apart in the category list', async () => {
    await open('/reports?year=2026', '2026', YEAR, [
      aCategory('ZZ-Cafe'),
      aCategory('pot:ZZ-Cafe', 'pot'),
    ]);

    const options = [...root().querySelectorAll('select option')].map((o) => o.textContent.trim());
    expect(options).toContain('ZZ-Cafe');
    expect(options).toContain('ZZ-Cafe (spending)');
  });

  it('asks for the label sums of a chosen category in that year', async () => {
    await open('/reports?year=2026');
    const select = root().querySelector<HTMLSelectElement>('select');
    if (!select) throw new Error('no category picker');
    select.value = 'daily';
    select.dispatchEvent(new Event('change'));
    TestBed.tick();
    getOne('/api/records/labels?year=2026&category=daily').flush(LABELS);
    await settle();

    expect(root().textContent).toContain('ZZ-trip');
    expect(root().textContent).toContain('120.00 UAH');
    expect(root().textContent).toContain('30.00 UAH');
  });

  it('explains an empty year and links the last year that has records', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/reports?year=2027', ReportsPage);
    TestBed.tick();
    flushLists([]);
    getOne('/api/totals?year=2027').flush({ year: 2027, months: [], totals: [] });
    await vi.waitFor(() => {
      TestBed.tick();
      getOne('/api/records?limit=1').flush({
        items: [aRecord({ periodStart: '2026-12-16' })],
        nextCursor: null,
      });
    });
    await settle();

    expect(root().textContent).toContain('No records in 2027');
    const link = [...root().querySelectorAll('a')].find((a) => a.textContent.includes('2026'));
    expect(link?.getAttribute('href')).toBe('/reports?year=2026');
  });

  it('loads the numbers again after a record is saved', async () => {
    await open('/reports?year=2026');
    TestBed.inject(RecordsChanged).notify();
    TestBed.tick();
    getOne('/api/totals?year=2026').flush(YEAR);
    flushLists();
    await settle();
  });

  it('shows the problem with a way to try again', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/reports?year=2026', ReportsPage);
    TestBed.tick();
    flushLists([]);
    getOne('/api/totals?year=2026').flush(
      { error: { code: 'internal', message: 'x' } },
      { status: 500, statusText: 'Server Error' },
    );
    await settle();
    expect(root().querySelector('[role="alert"]')?.textContent).toContain(problemText('internal'));
    press(/Try again/).click();
    await vi.waitFor(() => {
      TestBed.tick();
      getOne('/api/totals?year=2026').flush(YEAR);
    });
    await settle();
    expect(root().querySelectorAll('app-bar-chart .group').length).toBe(12);
  });

  it('says an empty year could not look for another one, and tries again', async () => {
    await openEmptyYearWithFailedSearch();

    expect(() => {
      TestBed.tick();
      harness.fixture.detectChanges();
    }).not.toThrow();
    expect(alertText()).toContain('This could not be loaded.');
    expect(root().textContent).not.toContain('No records yet.');

    press(/Try again/).click();
    await vi.waitFor(() => {
      TestBed.tick();
      getOne('/api/records?limit=1').flush({
        items: [aRecord({ periodStart: '2026-12-16' })],
        nextCursor: null,
      });
    });
    await settle();

    const link = [...root().querySelectorAll('a')].find((a) => a.textContent.includes('Show 2026'));
    expect(link?.getAttribute('href')).toBe('/reports?year=2026');
  });

  it('says the categories failed in place of the picker, and keeps the chart', async () => {
    await open('/reports?year=2026', '2026', YEAR, [], ['/api/names']);

    expect(alertText()).toContain('The categories could not be loaded.');
    expect(root().querySelector('select')).toBeNull();
    expect(root().querySelector('app-bar-chart')).not.toBeNull();

    press(/Try again/).click();
    await vi.waitFor(() => {
      TestBed.tick();
      getOne('/api/names').flush({ categories: [aCategory('daily', 'sheet')], labels: [] });
    });
    await settle();

    expect(root().querySelector('select')).not.toBeNull();
  });

  it('draws no amount without the currencies, and asks only them again', async () => {
    await open('/reports?year=2026', '2026', YEAR, [], ['/api/currencies']);

    expect(root().querySelector('app-bar-chart')).toBeNull();
    expect(alertText()).toContain('This could not be loaded.');

    press(/Try again/).click();
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const sent = http.match(() => true);
    expect(sent.map((r) => r.request.urlWithParams)).toEqual(['/api/currencies']);
    sent[0]!.flush({ items: CURRENCIES });
    await settle();

    expect(root().querySelectorAll('app-bar-chart .group').length).toBe(12);
  });

  it('shows no amount while the currencies are on their way', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/reports?year=2026', ReportsPage);
    TestBed.tick();
    const [currencies] = http.match('/api/currencies');
    flushLists();
    getOne('/api/totals?year=2026').flush(YEAR);
    await new Promise((resolve) => setTimeout(resolve, 0));
    TestBed.tick();
    harness.fixture.detectChanges();

    expect(root().querySelector('.year-totals')).toBeNull();
    expect(root().textContent).toContain('Loading…');

    currencies!.flush({ items: CURRENCIES });
    await settle();
  });

  it('says in Ukrainian that the categories could not be loaded', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open('/reports?year=2026', '2026', YEAR, [], ['/api/names']);

    expect(alertText()).toContain('Не вдалося завантажити категорії.');
    expectNoEnglish(root(), ['UAH', 'JPY']);
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open('/reports?year=2026');

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Звіти');
    expect(tableRows()[2]).toContain('Березень 2026');
    expectNoEnglish(root(), ['UAH', 'JPY']);
  });

  it('links only a month in which a period starts', async () => {
    await open('/reports?year=2026');

    const links = [...root().querySelectorAll('a.month-link')].map((a) => a.textContent.trim());
    expect(links).toEqual(['March 2026']);
    expect(tableRows()[0]).toContain('January 2026');
  });

  it('asks the periods again when they failed, and then links the months', async () => {
    await open('/reports?year=2026', '2026', YEAR, [], ['/api/periods']);
    expect(root().querySelector('a.month-link')).toBeNull();

    press(/Try again/).click();
    await vi.waitFor(() => {
      TestBed.tick();
      http
        .expectOne((req) => req.url === '/api/periods')
        .flush({
          periods: [aPeriod({ start: '2026-03-16', end: '2026-04-15' })],
          current: { start: '2027-01-16', end: '2027-02-15' },
        });
    });
    await settle();

    expect(root().querySelector('a.month-link')?.textContent.trim()).toBe('March 2026');
  });

  it('does not offer the empty year that is already on the screen', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/reports?year=2027', ReportsPage);
    TestBed.tick();
    flushLists([]);
    getOne('/api/totals?year=2027').flush({ year: 2027, months: [], totals: [] });
    await vi.waitFor(() => {
      TestBed.tick();
      getOne('/api/records?limit=1').flush({
        items: [aRecord({ periodStart: '2027-01-16' })],
        nextCursor: null,
      });
    });
    await settle();

    expect(root().textContent).toContain('No records in 2027');
    expect(root().textContent).not.toContain('Show 2027');
    expect(root().textContent).not.toContain('No records yet.');
  });

  it('says why a year is refused', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/reports?year=1800', ReportsPage);
    TestBed.tick();
    flushLists([]);
    getOne('/api/totals?year=1800').flush(
      {
        error: {
          code: 'validation_failed',
          reason: 'year_range',
          message: 'server words',
          params: { max: 9999 },
        },
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await settle();

    expect(alertText()).toContain(
      problemMessage({
        code: 'validation_failed',
        reason: 'year_range',
        message: '',
        params: { max: 9999 },
      }),
    );
    expect(alertText()).not.toContain('server words');
  });

  it('reads the category names again after a record is saved', async () => {
    await open('/reports?year=2026', '2026', YEAR, [aCategory('daily', 'sheet')]);

    TestBed.inject(RecordsChanged).notify();
    TestBed.tick();
    getOne('/api/totals?year=2026').flush(YEAR);
    getOne('/api/names').flush({
      categories: [aCategory('daily', 'sheet'), aCategory('ZZ-New')],
      labels: [],
    });
    flushLists();
    await settle();

    const options = [...root().querySelectorAll('select option')].map((o) => o.textContent.trim());
    expect(options).toContain('ZZ-New');
  });

  it('asks for no accounts', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/reports?year=2026', ReportsPage);
    TestBed.tick();

    expect(http.match('/api/storages')).toHaveLength(0);
    flushLists();
    getOne('/api/totals?year=2026').flush(YEAR);
    await settle();
  });

  it('names a category and a label by their Ukrainian names in the Ukrainian view', async () => {
    TestBed.inject(I18n).setLang('uk');
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/reports?year=2026', ReportsPage);
    TestBed.tick();
    getOne('/api/names').flush({
      categories: [aCategory('ZZ-Car', 'custom', null, 'ЗЗ-авто')],
      labels: [aLabel('ZZ-fuel', 'ЗЗ-пальне')],
    });
    flushLists();
    getOne('/api/totals?year=2026').flush(YEAR);
    await settle();

    const select = root().querySelector<HTMLSelectElement>('.picker select')!;
    expect([...select.options].map((o) => o.text.trim())).toContain('ЗЗ-авто');
    select.value = 'ZZ-Car';
    select.dispatchEvent(new Event('change'));
    TestBed.tick();
    const sums = { ...YEAR.totals[0]!, currency: 'UAH', count: 1 };
    http
      .expectOne((req) => req.url === '/api/records/labels')
      .flush({
        items: [
          { ...sums, label: 'ZZ-fuel' },
          { ...sums, label: null },
        ],
      });
    await settle();

    const names = [...root().querySelectorAll('[aria-labelledby="category-title"] tbody th')];
    expect(names.map((n) => n.textContent.trim())).toEqual(['ЗЗ-пальне', 'Без мітки']);
  });
});
