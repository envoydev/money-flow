import { Location } from '@angular/common';
import { HttpRequest } from '@angular/common/http';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CURRENCIES, aPeriod, aRecord } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { AddOpener } from '../../core/add-opener';
import { I18n } from '../../core/i18n/i18n';
import { CATEGORY_ICONS } from '../../core/icon/icons';
import { TransactionsPage } from './transactions-page';

const PERIODS = {
  periods: [
    aPeriod({ start: '2026-11-16', end: '2026-12-15' }),
    aPeriod({ start: '2026-10-16', end: '2026-11-15' }),
  ],
  current: { start: '2026-11-16', end: '2026-12-15' },
};

const NO_SUMS = {
  incomeMinor: 0,
  spendMinor: 0,
  savedMinor: 0,
  takenMinor: 0,
  setAsideMinor: 0,
  carriedMinor: 0,
  plannedMinor: 0,
};

const SUMMARY = {
  count: 19,
  totals: [
    { ...NO_SUMS, currency: 'UAH', incomeMinor: 4750000, spendMinor: 1728300, savedMinor: 300000 },
  ],
};

const LABELS = {
  items: [{ ...NO_SUMS, currency: 'UAH', spendMinor: 5000, label: 'ZZ-food', count: 2 }],
};

describe('TransactionsPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;
  let requests: HttpRequest<unknown>[];
  let records: unknown;
  let summary: unknown;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const listRequests = (): HttpRequest<unknown>[] =>
    requests.filter((request) => request.url === '/api/records');
  const text = (): string => root().textContent.replace(/\s+/g, ' ');
  const button = (name: string): HTMLButtonElement | undefined =>
    [...root().querySelectorAll('button')].find((b) => b.textContent.trim() === name);

  function bodyFor(url: string): unknown {
    switch (url) {
      case '/api/periods':
        return PERIODS;
      case '/api/currencies':
        return { items: CURRENCIES };
      case '/api/storages':
        return { items: [] };
      case '/api/names':
        return {
          blocks: ['daily', 'ZZ-trip'],
          labels: ['ZZ-food'],
          icons: [{ name: 'ZZ-trip', icon: 'plane' }],
        };
      case '/api/records/summary':
        return summary;
      case '/api/records/labels':
        return LABELS;
      default:
        return records;
    }
  }

  /** Answers every request the page has asked for, round after round, until it is quiet. */
  async function settle(): Promise<void> {
    for (let round = 0; round < 6; round++) {
      TestBed.tick();
      await new Promise((resolve) => setTimeout(resolve, 0));
      for (const pending of http.match(() => true)) {
        requests.push(pending.request);
        pending.flush(bodyFor(pending.request.url) as object);
      }
    }
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  async function open(url: string): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, TransactionsPage);
    await settle();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
    requests = [];
    summary = SUMMARY;
    records = { items: [aRecord({ id: 1, category: 'daily' })], nextCursor: 'c1' };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'transactions', component: TransactionsPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('sends the category and the period of the address, and shows the sums of the filter', async () => {
    await open('/transactions?category=daily&period=2026-11-16');

    const params = listRequests()[0]?.params;
    expect(params?.get('category')).toBe('daily');
    expect(params?.get('period')).toBe('2026-11-16');
    expect(text()).toContain('19 transactions');
    expect(text()).toContain('Money in 47 500.00 UAH');
    expect(text()).toContain('Money out 17 283.00 UAH');
    expect(text()).toContain('Put into savings 3 000.00 UAH');
  });

  it('opens the current period when the address names none', async () => {
    await open('/transactions');

    expect(listRequests()[0]?.params.get('period')).toBe('2026-11-16');
  });

  it('waits 300 ms after typing, then sends one request for all dates', async () => {
    await open('/transactions?period=2026-11-16');
    const before = listRequests().length;

    const input = root().querySelector<HTMLInputElement>('input[type="search"]');
    if (!input) throw new Error('no search box');
    for (const value of ['c', 'co', 'coffee']) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    vi.advanceTimersByTime(299);
    await settle();
    expect(listRequests()).toHaveLength(before);

    vi.advanceTimersByTime(1);
    await settle();

    expect(listRequests()).toHaveLength(before + 1);
    const params = listRequests().at(-1)?.params;
    expect(params?.get('q')).toBe('coffee');
    expect(params?.has('period')).toBe(false);
    expect(text()).toContain('All dates');
  });

  it('narrows a search to one period again when the period is switched', async () => {
    await open('/transactions?q=coffee');
    expect(listRequests()[0]?.params.has('period')).toBe(false);

    const next = root().querySelector<HTMLAnchorElement>('a[aria-label="Previous period"]');
    next?.click();
    await settle();

    expect(TestBed.inject(Router).url).toContain('period=');
    expect(listRequests().at(-1)?.params.get('period')).not.toBeNull();
  });

  it('finds Everyday by the shown name and sends the stored name as qc', async () => {
    await open('/transactions?q=everyday');

    expect(listRequests()[0]?.params.getAll('qc')).toEqual(['daily']);
  });

  it('takes the filters off and keeps the period on Clear filters', async () => {
    await open('/transactions?category=daily&period=2026-11-16');

    button('Clear filters')?.click();
    await settle();

    expect(TestBed.inject(Router).url).toBe('/transactions?period=2026-11-16');
  });

  it('starts the Add form with the category the list shows', async () => {
    await open('/transactions?category=ZZ-trip');
    root().querySelector<HTMLButtonElement>('app-page-header button.add')?.click();

    expect(TestBed.inject(AddOpener).request()).toEqual({ tab: 'spend', category: 'ZZ-trip' });
  });

  it('shows money taken from savings as its own sum, with no minus', async () => {
    summary = {
      count: 2,
      totals: [{ ...NO_SUMS, currency: 'UAH', savedMinor: 100000, takenMinor: 250000 }],
    };
    await open('/transactions');

    expect(text()).toContain('Put into savings 1 000.00 UAH');
    expect(text()).toContain('Taken from savings 2 500.00 UAH');
    expect(text()).not.toContain('-1 500.00');
  });

  it('shows the icon a user picked for a category', async () => {
    records = { items: [aRecord({ id: 1, category: 'ZZ-trip' })], nextCursor: null };
    await open('/transactions');

    expect(root().querySelector('app-record-list .icon-circle path')?.getAttribute('d')).toBe(
      CATEGORY_ICONS['plane']?.icon[4],
    );
  });

  it('says nothing matches, with one button, when a filter finds no record', async () => {
    records = { items: [], nextCursor: null };
    await open('/transactions?category=daily&period=2026-11-16');

    expect(text()).toContain('No transactions match these filters.');
    expect(root().querySelectorAll('app-empty-state button')).toHaveLength(1);
  });

  it('shows the label sums of a category, and a click adds the label to the address', async () => {
    await open('/transactions?category=daily&period=2026-11-16');

    expect(text()).toContain('A record with two labels counts in both.');
    const link = [...root().querySelectorAll('a')].find((a) => a.textContent.includes('ZZ-food'));
    expect(link).toBeDefined();
    link?.click();
    await settle();

    expect(TestBed.inject(Router).url).toContain('label=ZZ-food');
    expect(TestBed.inject(Router).url).toContain('category=daily');
  });

  it('shows no label sums with no category', async () => {
    await open('/transactions?period=2026-11-16');

    expect(text()).not.toContain('By label');
  });

  it('keeps the filters in the address when the category is chosen', async () => {
    await open('/transactions?period=2026-11-16');
    const select = root().querySelector<HTMLSelectElement>('select[name="category"]');
    if (!select) throw new Error('no category filter');
    expect([...select.options].map((o) => o.textContent.trim())).toEqual([
      'All',
      'Everyday',
      'ZZ-trip',
      'No category',
    ]);

    select.value = 'daily';
    select.dispatchEvent(new Event('change'));
    await settle();

    expect(TestBed.inject(Router).url).toBe('/transactions?period=2026-11-16&category=daily');
  });

  it('sends the cursor on Show more', async () => {
    await open('/transactions?period=2026-11-16');
    records = { items: [aRecord({ id: 2 })], nextCursor: null };

    button('Show more')?.click();
    await settle();

    expect(listRequests().at(-1)?.params.get('cursor')).toBe('c1');
    expect(root().querySelectorAll('app-record-list tbody tr')).toHaveLength(2);
  });

  it('says a record was deleted when the record page sent it here', async () => {
    harness = await RouterTestingHarness.create();
    await TestBed.inject(Router).navigateByUrl('/transactions', {
      state: { notice: 'Record deleted.' },
    });
    await settle();

    expect(root().querySelector('.notice')?.textContent.trim()).toBe('Record deleted.');
    expect(document.querySelector('.cdk-live-announcer-element')).not.toBeNull();
    expect(TestBed.inject(Location).getState()).not.toHaveProperty('notice');

    await TestBed.inject(Router).navigateByUrl('/transactions?type=deposit');
    await settle();
    expect(root().querySelector('.notice')).toBeNull();
  });

  it('starts no search from text typed just before Clear filters', async () => {
    await open('/transactions?category=daily&period=2026-11-16');
    const search = root().querySelector<HTMLInputElement>('input[type="search"]');
    if (!search) throw new Error('no search field');
    search.value = 'ZZ-tyres';
    search.dispatchEvent(new Event('input'));
    TestBed.tick();
    harness.fixture.detectChanges();

    button('Clear filters')?.click();
    await settle();
    vi.advanceTimersByTime(1000);
    await settle();

    expect(TestBed.inject(Router).url).toBe('/transactions?period=2026-11-16');
    expect(search.value).toBe('');
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open('/transactions?category=daily&period=2026-11-16');

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Операції');
    expect(text()).toContain('19 операцій');
    expectNoEnglish(root(), ['ZZ-food', 'ZZ-trip']);
  });
});
