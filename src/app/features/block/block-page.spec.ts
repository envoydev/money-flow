import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { PeriodList } from '../../core/api/api-types';
import { CURRENCIES, aBlock, aPeriod, aRecord } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { BlockPage } from './block-page';

const LIST: PeriodList = {
  periods: [
    aPeriod({ start: '2026-11-16', end: '2026-12-15' }),
    aPeriod({ start: '2026-10-16', end: '2026-11-15' }),
  ],
  current: { start: '2026-11-16', end: '2026-12-15' },
};

const INCOME = aBlock({
  name: 'income',
  records: 60,
  totals: [{ currency: 'UAH', income: 500000, spend: 0, transfer: 0, carryOver: 0, planned: 0 }],
});

describe('BlockPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => root().textContent.replace(/\s+/g, ' ');
  const cards = (): string[] =>
    [...root().querySelectorAll('.summary-card')].map((c) =>
      [...c.children]
        .map((part) => part.textContent.trim())
        .join(' ')
        .replace(/\s+/g, ' '),
    );
  const getOne = (url: string) =>
    http.expectOne((req) => req.method === 'GET' && req.urlWithParams === url);
  const href = (name: string): string | null =>
    Array.from(root().querySelectorAll('a'))
      .find((a) => (a.getAttribute('aria-label') ?? a.textContent.trim()) === name)
      ?.getAttribute('href') ?? null;

  async function answer(url: string, body: unknown): Promise<void> {
    const request = await vi.waitFor(() => {
      TestBed.tick();
      return getOne(url);
    });
    request.flush(body as object);
  }

  async function settle(): Promise<void> {
    await harness.fixture.whenStable();
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  async function open(url: string, state?: Record<string, string>): Promise<void> {
    harness = await RouterTestingHarness.create();
    if (state === undefined) await harness.navigateByUrl(url, BlockPage);
    else await TestBed.inject(Router).navigateByUrl(url, { state });
    await answer('/api/periods?today=2026-12-07', LIST);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: [] });
    await answer('/api/periods/2026-11-16/blocks', [INCOME, aBlock({ name: 'daily' })]);
    await answer('/api/records?period=2026-11-16&category=income&limit=50', {
      items: [aRecord({ id: 1, currency: 'UAH', amountMinor: 100 })],
      nextCursor: 'c1',
    });
    await settle();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'block/:name', component: BlockPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
  });

  it('opens the current period with no ?period and lists the block records', async () => {
    await open('/block/income');

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Income');
    expect(text()).toContain('November 2026');
    expect(root().querySelectorAll('app-record-list tbody tr')).toHaveLength(1);
  });

  it('opens the given period', async () => {
    await open('/block/income?period=2026-11-16');

    expect(text()).toContain('November 2026');
  });

  it('shows the sums of the blocks response, not of the loaded page', async () => {
    await open('/block/income');

    expect(cards()).toEqual(['Income 5 000.00 UAH']);
    expect(text()).toContain('60 records');
  });

  it('sends the cursor on Show more', async () => {
    await open('/block/income');

    root().querySelector<HTMLButtonElement>('button.show-more')?.click();
    await answer('/api/records?period=2026-11-16&category=income&limit=50&cursor=c1', {
      items: [aRecord({ id: 2 })],
      nextCursor: null,
    });
    await settle();

    expect(root().querySelectorAll('app-record-list tbody tr')).toHaveLength(2);
    expect(root().querySelector('button.show-more')).toBeNull();
  });

  it('drops a Show more page that lands after the period changed', async () => {
    await open('/block/income');
    root().querySelector<HTMLButtonElement>('button.show-more')?.click();
    const late = await vi.waitFor(() => {
      TestBed.tick();
      return getOne('/api/records?period=2026-11-16&category=income&limit=50&cursor=c1');
    });

    await harness.navigateByUrl('/block/income?period=2026-10-16');
    await answer('/api/periods/2026-10-16/blocks', [INCOME]);
    await answer('/api/records?period=2026-10-16&category=income&limit=50', {
      items: [aRecord({ id: 20 })],
      nextCursor: null,
    });
    late.flush({ items: [aRecord({ id: 2 })], nextCursor: 'c2' });
    await settle();

    expect(root().querySelectorAll('app-record-list tbody tr')).toHaveLength(1);
    expect(root().querySelector('button.show-more')).toBeNull();
  });

  it('links Add to Income with the period and the block', async () => {
    await open('/block/income');

    expect(href('Add to Income')).toBe('/records/new?period=2026-11-16&block=income');
  });

  it('says a record was deleted when the record page sent it here', async () => {
    await open('/block/income', { notice: 'Record deleted.' });

    expect(root().querySelector('[role="status"]')?.textContent.trim()).toBe('Record deleted.');
  });

  it('says nothing on a plain visit', async () => {
    await open('/block/income');

    expect(root().querySelector('[role="status"]')?.textContent.trim() ?? '').toBe('');
  });

  it('keeps the block in the Previous link', async () => {
    await open('/block/income');

    expect(href('Previous period')).toBe('/block/income?period=2026-10-16');
  });

  it('shows the category icon beside its name', async () => {
    await open('/block/income');

    expect(root().querySelector('.section-header .icon-circle app-icon')).not.toBeNull();
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open('/block/income');

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Дохід');
    expect(cards()).toEqual(['Дохід 5 000.00 UAH']);
    expectNoEnglish(root());
    localStorage.clear();
  });
});
