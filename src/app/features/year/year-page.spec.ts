import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatCardHarness } from '@angular/material/card/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { problemText } from '../../core/api/api-error';
import type { YearTotals } from '../../core/api/api-types';
import { CURRENCIES, aTotal } from '../../../testing/api-fixtures';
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
  });

  it('shows twelve months with income and spend per currency, never converted', async () => {
    await open('/year?year=2026', '/api/totals?year=2026');
    const months = Array.from(root().querySelectorAll('.months > li'));
    expect(months).toHaveLength(12);
    expect(months[2]?.textContent).toContain('March 2026');
    expect(months[2]?.textContent).toContain('UAH Income 1\u00a0000.00 Spend 250.00');
    expect(months[2]?.textContent).toContain('JPY Income 0 Spend 700');
    expect(months[0]?.textContent).toContain('No records');
  });

  it('shows the year totals per currency', async () => {
    await open('/year?year=2026', '/api/totals?year=2026');
    const total = root().querySelector('.year-total')?.textContent ?? '';
    expect(total).toContain('UAH Income 1\u00a0000.00 Spend 250.00 Net 750.00');
    expect(total).toContain('JPY Income 0 Spend 700 Net -700');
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
    expect(root().querySelectorAll('.months > li')).toHaveLength(12);
  });

  it('shows each month as a Material card and the year bar as Material buttons', async () => {
    await open('/year?year=2026', '/api/totals?year=2026');
    const loader = TestbedHarnessEnvironment.loader(harness.fixture);
    expect(await loader.getAllHarnesses(MatCardHarness.with({ ancestor: '.months' }))).toHaveLength(
      12,
    );
    const bar = await loader.getAllHarnesses(MatButtonHarness.with({ ancestor: '.year-bar' }));
    expect(await Promise.all(bar.map((button) => button.getText()))).toEqual([
      'Previous year',
      'Next year',
    ]);
  });
});
