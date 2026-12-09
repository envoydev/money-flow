import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { problemText } from '../../core/api/api-error';
import type { YearTotals } from '../../core/api/api-types';
import { CURRENCIES, aTotal } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { YearPage } from './year-page';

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
  ],
  totals: [
    aTotal({ currency: 'JPY', incomeMinor: 0, spendMinor: 700 }),
    aTotal({ currency: 'UAH', incomeMinor: 100000, spendMinor: 25000 }),
  ],
};

describe('YearPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const link = (name: RegExp): HTMLAnchorElement => {
    const found = Array.from(root().querySelectorAll('a')).find((a) => name.test(a.textContent));
    if (!found) throw new Error(`no link matching ${name}`);
    return found;
  };
  const rows = (part: 'tbody' | 'tfoot'): string[] =>
    [...root().querySelectorAll(`table.data-table ${part} tr`)].map((row) =>
      [...row.children]
        .map((cell) => cell.textContent.trim())
        .join(' ')
        .replace(/\s+/g, ' '),
    );
  const monthRows = (): number =>
    root().querySelectorAll('table.data-table tbody th[scope="row"]').length;
  const getOne = (url: string) =>
    http.expectOne((req) => req.method === 'GET' && req.urlWithParams === url);

  async function settle(): Promise<void> {
    await harness.fixture.whenStable();
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  async function open(url: string, totalsUrl: string, body: YearTotals = YEAR): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, YearPage);
    TestBed.tick();
    getOne('/api/currencies').flush({ items: CURRENCIES });
    getOne(totalsUrl).flush(body);
    await settle();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2027, 1, 3, 12, 0));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'year', component: YearPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('shows twelve months with income, spend and net per currency, never converted', async () => {
    await open('/year?year=2026', '/api/totals?year=2026');

    expect(monthRows()).toBe(12);
    const body = rows('tbody');
    expect(body[0]).toBe('January 2026 No records');
    expect(body[2]).toBe('March 2026 UAH 1 000.00 250.00 750.00');
    expect(body[3]).toBe('JPY 0 700 -700');
  });

  it('shows the year totals per currency in the table foot', async () => {
    await open('/year?year=2026', '/api/totals?year=2026');

    expect(rows('tfoot')).toEqual(['Whole year JPY 0 700 -700', 'UAH 1 000.00 250.00 750.00']);
  });

  it('links each month to its records', async () => {
    await open('/year?year=2026', '/api/totals?year=2026');
    expect(link(/March 2026/).getAttribute('href')).toBe('/?month=2026-03');
  });

  it('links the previous and next year', async () => {
    await open('/year?year=2026', '/api/totals?year=2026');
    expect(link(/Previous year/).getAttribute('href')).toBe('/year?year=2025');
    expect(link(/Next year/).getAttribute('href')).toBe('/year?year=2027');
  });

  it('falls back to the current year', async () => {
    await open('/year?year=x', '/api/totals?year=2027', { year: 2027, months: [], totals: [] });
    expect(root().querySelector('h1')?.textContent).toContain('2027');
    expect(root().textContent).toContain('No income or spend this year');
  });

  it('shows the problem with a way to try again', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/year?year=2026', YearPage);
    TestBed.tick();
    getOne('/api/currencies').flush({ items: CURRENCIES });
    getOne('/api/totals?year=2026').flush(
      { error: { code: 'internal', message: 'x' } },
      { status: 500, statusText: 'Server Error' },
    );
    await settle();
    expect(root().querySelector('[role="alert"]')?.textContent).toContain(problemText('internal'));
    Array.from(root().querySelectorAll('button'))
      .find((b) => b.textContent.includes('Try again'))
      ?.click();
    await vi.waitFor(() => {
      TestBed.tick();
      getOne('/api/totals?year=2026').flush(YEAR);
    });
    await settle();
    expect(monthRows()).toBe(12);
  });

  it('keeps the table in its own scroll box and the year bar as Material buttons', async () => {
    await open('/year?year=2026', '/api/totals?year=2026');
    expect(root().querySelector('.table-box > table.data-table')).not.toBeNull();
    const loader = TestbedHarnessEnvironment.loader(harness.fixture);
    const bar = await loader.getAllHarnesses(MatButtonHarness.with({ ancestor: '.year-bar' }));
    expect(await Promise.all(bar.map((button) => button.getText()))).toEqual([
      'Previous year',
      'Next year',
    ]);
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open('/year?year=2026', '/api/totals?year=2026');

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Рік 2026');
    expect(rows('tbody')[2]).toBe('Березень 2026 UAH 1 000.00 250.00 750.00');
    expectNoEnglish(root(), ['JPY']);
  });
});
