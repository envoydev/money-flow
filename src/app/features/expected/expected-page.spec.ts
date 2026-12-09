import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { PeriodList } from '../../core/api/api-types';
import { CURRENCIES, aBlock, aPeriod, aRecord } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { ExpectedPage } from './expected-page';

const LIST: PeriodList = {
  periods: [aPeriod({ start: '2026-11-16', end: '2026-12-15' })],
  current: { start: '2026-11-16', end: '2026-12-15' },
};

const zero = { income: 0, spend: 0, transfer: 0, carryOver: 0, planned: 0 };

describe('ExpectedPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => root().textContent.replace(/\s+/g, ' ');
  const getOne = (url: string) =>
    http.expectOne((req) => req.method === 'GET' && req.urlWithParams === url);

  async function answer(url: string, body: unknown): Promise<void> {
    const request = await vi.waitFor(() => {
      TestBed.tick();
      return getOne(url);
    });
    request.flush(body as object);
  }

  async function open(url: string): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, ExpectedPage);
    await answer('/api/periods?today=2026-12-07', LIST);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: [] });
    await answer('/api/periods/2026-11-16/blocks', [
      aBlock({ name: 'mandatory', totals: [{ currency: 'UAH', ...zero, spend: 30000 }] }),
      aBlock({
        name: 'planned',
        records: 2,
        totals: [{ currency: 'UAH', ...zero, planned: 7000, spend: 2500 }],
      }),
    ]);
    for (const block of ['mandatory', 'planned', 'subscriptions']) {
      await answer(`/api/records?period=2026-11-16&category=${block}&limit=50`, {
        items:
          block === 'planned'
            ? [aRecord({ id: 9, direction: 'planned', currency: 'UAH', amountMinor: 7000 })]
            : [],
        nextCursor: null,
      });
    }
    await harness.fixture.whenStable();
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'expected', component: ExpectedPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('opens the current period and shows the three expected blocks', async () => {
    await open('/expected');

    const headings = Array.from(root().querySelectorAll('h2')).map((h) => h.textContent.trim());
    expect(headings).toEqual(['Mandatory', 'Planned', 'Subscriptions']);
    expect(text()).toContain('November 2026');
  });

  it('shows the planned sums not paid and paid from the blocks response', async () => {
    await open('/expected');

    expect(text()).toContain('Not paid 70.00 UAH');
    expect(text()).toContain('Paid 25.00 UAH');
  });

  it('marks a planned row as not paid', async () => {
    await open('/expected?period=2026-11-16');

    expect(root().querySelector('.planned app-record-list')?.textContent).toContain('not paid');
  });

  it('links each section to add a record to its block', async () => {
    await open('/expected');

    const add = root().querySelector<HTMLAnchorElement>('.subscriptions a.add');
    expect(add?.getAttribute('href')).toBe('/records/new?period=2026-11-16&block=subscriptions');
  });

  it('shows each expected section as a card with its icon', async () => {
    await open('/expected');

    const cards = root().querySelectorAll('section.card');
    expect(cards).toHaveLength(3);
    expect(cards[0]?.querySelector('.section-header .icon-circle app-icon') ?? null).not.toBeNull();
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open('/expected');

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Очікувані');
    expectNoEnglish(root());
  });
});
