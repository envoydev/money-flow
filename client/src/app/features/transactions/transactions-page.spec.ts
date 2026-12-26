import { Location } from '@angular/common';
import { HttpRequest } from '@angular/common/http';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  CURRENCIES,
  aCategory,
  aLabel,
  aPeriod,
  aRecord,
  aStorage,
} from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { AddOpener } from '../../core/add-opener';
import type { Names, Storage } from '../../core/api/api-types';
import { I18n } from '../../core/i18n/i18n';
import { CATEGORY_ICONS } from '../../core/icon/icons';
import { RecordsChanged } from '../../core/records-changed';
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
  let storages: Storage[];
  let failing: Set<string>;
  let names: Names;

  const asked = (): string[] => requests.map((request) => request.url);
  const alerts = (): string[] =>
    [...root().querySelectorAll('app-load-failed p')].map((p) => p.textContent.trim());

  async function tryAgain(): Promise<string[]> {
    const before = requests.length;
    failing.clear();
    button('Try again')?.click();
    await settle();
    return asked().slice(before);
  }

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
        return { items: storages };
      case '/api/names':
        return names;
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
        if (failing.has(pending.request.url)) {
          pending.flush(null, { status: 500, statusText: 'Server Error' });
        } else {
          pending.flush(bodyFor(pending.request.url) as object);
        }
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
    failing = new Set();
    names = {
      categories: [aCategory('daily', 'sheet'), aCategory('ZZ-trip', 'custom', 'plane')],
      labels: [aLabel('ZZ-food')],
    };
    summary = SUMMARY;
    storages = [];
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

  it.each([
    ['under the list', [aRecord({ id: 1 })]],
    ['in the empty list', []],
  ])('moves the keyboard to the title when Clear filters %s leaves', async (_where, items) => {
    records = { items, nextCursor: null };
    await open('/transactions?category=daily&period=2026-11-16');
    const clear = button('Clear filters')!;
    clear.focus();
    clear.click();
    await settle();

    expect(clear.isConnected).toBe(false);
    expect(document.activeElement).toBe(root().querySelector('h1'));
  });

  it('keeps the keyboard in the filters sheet when its Clear filters leaves', async () => {
    await open('/transactions?category=daily&period=2026-11-16');
    root().querySelector<HTMLButtonElement>('.filters-button')?.click();
    await settle();
    const sheet = document.querySelector<HTMLElement>('.sheet')!;
    const clear = [...sheet.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === 'Clear filters',
    )!;
    clear.focus();
    clear.click();
    await settle();

    expect(clear.isConnected).toBe(false);
    expect(document.activeElement).toBe(sheet.querySelector('h2'));
  });

  it('keeps the month on Clear filters', async () => {
    await open('/transactions?category=daily&month=2026-10');

    button('Clear filters')?.click();
    await settle();

    expect(TestBed.inject(Router).url).toBe('/transactions?month=2026-10');
  });

  it('sends a search no period that is not a real day', async () => {
    await open('/transactions?q=tea&period=2026-02-30');

    expect(listRequests()[0]?.params.has('period')).toBe(false);
  });

  it.each(['', '0', '-1', '1.5', 'x'])('takes account=%s as no account', async (account) => {
    await open(`/transactions?period=2026-11-16&account=${account}`);

    expect(listRequests()[0]?.params.has('account')).toBe(false);
  });

  it('reads the names again after a record is saved elsewhere, and the list once', async () => {
    await open('/transactions?q=everyday');
    const before = requests.length;

    TestBed.inject(RecordsChanged).notify();
    await settle();

    const again = asked().slice(before);
    expect(again).toContain('/api/names');
    expect(again.filter((url) => url === '/api/records')).toHaveLength(1);
  });

  it('starts the Add form with the category the list shows', async () => {
    await open('/transactions?category=ZZ-trip');
    root().querySelector<HTMLButtonElement>('app-page-header button.add')?.click();

    expect(TestBed.inject(AddOpener).request()).toEqual({ tab: 'spend', fromList: 'ZZ-trip' });
  });

  it.each(['savings:ZZ-Gone', 'pot:ZZ-Gone'])(
    'leaves it to the Add form what the category %s is',
    async (category) => {
      await open(`/transactions?category=${encodeURIComponent(category)}`);
      headerAdd();

      expect(TestBed.inject(AddOpener).request()).toEqual({ tab: 'spend', fromList: category });
    },
  );

  const headerAdd = (): void =>
    root().querySelector<HTMLButtonElement>('app-page-header button.add')?.click();

  it('hands the shown period and the filtered account to the Add form', async () => {
    await open('/transactions?period=2026-10-16&account=7&category=ZZ-trip');
    headerAdd();

    expect(TestBed.inject(AddOpener).request()).toEqual({
      tab: 'spend',
      fromList: 'ZZ-trip',
      account: 7,
      period: '2026-10-16',
    });
  });

  it('hands no period while a search covers all dates', async () => {
    await open('/transactions?q=tea&month=2026-10&account=7');
    headerAdd();

    expect(TestBed.inject(AddOpener).request()).toEqual({ tab: 'spend', account: 7 });
  });

  it('starts the Add of the empty list as the header does', async () => {
    records = { items: [], nextCursor: null };
    await open('/transactions?period=2026-10-16');
    [...root().querySelectorAll<HTMLButtonElement>('app-empty-state button')][0]?.click();

    expect(TestBed.inject(AddOpener).request()).toEqual({ tab: 'spend', period: '2026-10-16' });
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

  it('shows only the money that came back when its filter is in the address', async () => {
    await open('/transactions?cameBack=yes');

    const select = root().querySelector<HTMLSelectElement>('select[name="cameBack"]');
    expect(select?.value).toBe('yes');
    expect(listRequests().at(-1)?.params.get('cameBack')).toBe('yes');
    expect(button('Clear filters')).toBeDefined();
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

  it('moves the keyboard to the first new record when the last Show more leaves', async () => {
    await open('/transactions?period=2026-11-16');
    records = { items: [aRecord({ id: 2 }), aRecord({ id: 3 })], nextCursor: null };
    const more = button('Show more')!;
    more.focus();
    more.click();
    await settle();

    expect(more.isConnected).toBe(false);
    expect(document.activeElement?.getAttribute('href')).toBe('/transactions/2');
  });

  it('stays quiet when the page is left while Show more loads', async () => {
    await open('/transactions?period=2026-11-16');
    const shown = vi.spyOn(harness.routeDebugElement?.componentInstance, 'showMore');
    button('Show more')!.click();
    const next = http.expectOne((req) => req.params.get('cursor') === 'c1');
    harness.fixture.destroy();
    next.flush({ items: [aRecord({ id: 2 })], nextCursor: null });

    await expect(shown.mock.results[0]?.value).resolves.toBeUndefined();
  });

  it('leaves the keyboard on Show more while there is more', async () => {
    await open('/transactions?period=2026-11-16');
    records = { items: [aRecord({ id: 2 })], nextCursor: 'c2' };
    const more = button('Show more')!;
    more.focus();
    more.click();
    await settle();

    expect(document.activeElement).toBe(more);
  });

  it('keeps Show more focusable while the next page loads, and asks for it once', async () => {
    await open('/transactions?period=2026-11-16');
    records = { items: [aRecord({ id: 2 })], nextCursor: null };

    button('Show more')?.click();
    TestBed.tick();
    harness.fixture.detectChanges();
    const more = button('Show more')!;
    expect(more.disabled).toBe(false);
    expect(more.getAttribute('aria-disabled')).toBe('true');
    more.click();
    await settle();

    expect(listRequests().filter((r) => r.params.get('cursor') === 'c1')).toHaveLength(1);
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

  it('keeps a typed trailing space after the search has run, and takes an address from outside', async () => {
    await open('/transactions?period=2026-11-16');
    const input = root().querySelector<HTMLInputElement>('input[type="search"]')!;

    input.value = 'coffee ';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(300);
    await settle();

    expect(TestBed.inject(Router).url).toContain('q=coffee');
    expect(input.value).toBe('coffee ');

    await harness.navigateByUrl('/transactions?q=tea');
    await settle();
    expect(input.value).toBe('tea');
  });

  it('offers to try again when the periods cannot be read, and loads after it', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/transactions', TransactionsPage);
    for (let round = 0; round < 6; round++) {
      TestBed.tick();
      await new Promise((resolve) => setTimeout(resolve, 0));
      for (const pending of http.match(() => true)) {
        if (pending.request.url === '/api/periods') {
          pending.flush(null, { status: 500, statusText: 'Server Error' });
        } else {
          pending.flush(bodyFor(pending.request.url) as object);
        }
      }
    }
    harness.fixture.detectChanges();

    expect(root().querySelector('app-load-failed')).not.toBeNull();
    expect(text()).not.toContain('Loading');

    button('Try again')?.click();
    await settle();

    expect(root().querySelector('app-load-failed')).toBeNull();
    expect(listRequests()[0]?.params.get('period')).toBe('2026-11-16');
  });

  it('keeps the rows and offers to load the filter lists again when the names fail', async () => {
    failing.add('/api/names');
    await open('/transactions');

    expect(alerts()).toEqual(['The filter lists could not be loaded.']);
    expect(root().querySelector('app-record-list')).not.toBeNull();
    expect(await tryAgain()).toEqual(['/api/names']);
    expect(alerts()).toEqual([]);
  });

  it('keeps the found rows and totals when the names fail on a later read', async () => {
    await open('/transactions?q=everyday');
    const rows = root().querySelectorAll('app-record-list tbody tr').length;
    expect(rows).toBeGreaterThan(0);
    expect(text()).toContain('19 transactions');

    failing.add('/api/names');
    TestBed.inject(RecordsChanged).notify();
    await settle();

    expect(alerts()).toEqual(['The filter lists could not be loaded.']);
    expect(root().querySelectorAll('app-record-list tbody tr')).toHaveLength(rows);
    expect(text()).toContain('19 transactions');
  });

  it('sends no half search and says no false empty text while the names fail', async () => {
    failing.add('/api/names');
    records = { items: [], nextCursor: null };
    await open('/transactions?q=everyday');

    expect(listRequests()).toHaveLength(0);
    expect(alerts()).toEqual(['The transactions could not be loaded.']);
    expect(text()).not.toContain('No transactions match');

    await tryAgain();
    expect(listRequests()[0]?.params.getAll('qc')).toEqual(['daily']);
  });

  it.each(['/api/records/summary', '/api/records/labels'])(
    'keeps the rows and offers the totals again when %s fails',
    async (url) => {
      failing.add(url);
      await open('/transactions?category=daily');

      expect(alerts()).toEqual(['The totals could not be loaded.']);
      expect(root().querySelector('app-record-list')).not.toBeNull();
      expect(text().includes('19 transactions')).toBe(url === '/api/records/labels');
      expect(await tryAgain()).toEqual([url]);
      expect(alerts()).toEqual([]);
    },
  );

  it('shows no row and no amount while the currencies fail', async () => {
    failing.add('/api/currencies');
    await open('/transactions?category=daily');

    expect(alerts()).toEqual(['The transactions could not be loaded.']);
    expect(root().querySelector('app-record-list')).toBeNull();
    expect(text()).not.toContain('UAH');
    expect(button('Clear filters')).toBeUndefined();
    expect(await tryAgain()).toEqual(['/api/currencies']);
    expect(text()).toContain('Money in 47 500.00 UAH');
  });

  it('gives one alert when several reads fail at once', async () => {
    for (const url of ['/api/names', '/api/currencies', '/api/records']) failing.add(url);
    await open('/transactions');

    expect(root().querySelectorAll('app-load-failed')).toHaveLength(1);
    expect((await tryAgain()).sort()).toEqual(['/api/currencies', '/api/names', '/api/records']);
    expect(alerts()).toEqual([]);
  });

  it('keeps the found rows and offers the periods again during a search', async () => {
    failing.add('/api/periods');
    await open('/transactions?q=coffee');

    expect(alerts()).toEqual(['The periods could not be loaded.']);
    expect(root().querySelector('app-record-list')).not.toBeNull();
    expect(await tryAgain()).toContain('/api/periods');
    expect(alerts()).toEqual([]);
  });

  it('keeps loading, with no main alert, while a search waits for the names and the periods failed', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/transactions?q=coffee', TransactionsPage);
    const names: TestRequest[] = [];
    for (let round = 0; round < 6; round++) {
      TestBed.tick();
      await new Promise((resolve) => setTimeout(resolve, 0));
      for (const pending of http.match(() => true)) {
        if (pending.request.url === '/api/names') {
          names.push(pending);
        } else if (pending.request.url === '/api/periods') {
          pending.flush(null, { status: 500, statusText: 'Server Error' });
        } else {
          pending.flush(bodyFor(pending.request.url) as object);
        }
      }
    }
    harness.fixture.detectChanges();

    expect(alerts()).toEqual(['The periods could not be loaded.']);
    expect(text()).toContain('Loading');

    for (const pending of names) pending.flush(bodyFor('/api/names') as object);
    await settle();
  });

  it('speaks only Ukrainian in the failed state', async () => {
    TestBed.inject(I18n).setLang('uk');
    failing.add('/api/currencies');
    await open('/transactions');

    expect(alerts()).toEqual(['Не вдалося завантажити операції.']);
    expectNoEnglish(root(), ['ZZ-food', 'ZZ-trip']);
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open('/transactions?category=daily&period=2026-11-16');

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Операції');
    expect(text()).toContain('19 операцій');
    expectNoEnglish(root(), ['ZZ-food', 'ZZ-trip']);
  });

  it('names the filters and searches by the Ukrainian names in the Ukrainian view', async () => {
    names = {
      categories: [
        aCategory('daily', 'sheet'),
        aCategory('ZZ-trip', 'custom', null, 'ЗЗ-подорож'),
        aCategory('pot:ZZ-car', 'pot', null, 'ЗЗ-авто'),
      ],
      labels: [aLabel('ZZ-a', 'ЗЗ-їжа'), aLabel('ZZ-b', 'ЗЗ-авто')],
    };
    TestBed.inject(I18n).setLang('uk');
    await open('/transactions?category=ZZ-trip&label=ZZ-a&q=ЗЗ-подо');

    const options = (name: string): string[] =>
      [...root().querySelectorAll<HTMLOptionElement>(`select[name="${name}"] option`)].map((o) =>
        o.textContent.trim(),
      );
    expect(options('category').slice(2, 4)).toEqual(['ЗЗ-подорож', 'ЗЗ-авто']);
    expect(options('label').slice(1)).toEqual(['ЗЗ-авто', 'ЗЗ-їжа']);
    const request = listRequests().at(-1)!;
    expect(request.params.get('category')).toBe('ZZ-trip');
    expect(request.params.get('label')).toBe('ZZ-a');
    expect(request.params.getAll('qc')).toEqual(['ZZ-trip']);
  });

  it('names the label sums by the Ukrainian names, and filters by the stored one', async () => {
    names = { categories: [aCategory('daily', 'sheet')], labels: [aLabel('ZZ-food', 'ЗЗ-їжа')] };
    TestBed.inject(I18n).setLang('uk');
    await open('/transactions?category=daily&period=2026-11-16');

    const link = root().querySelector<HTMLAnchorElement>('.label-sums a')!;
    expect(link.textContent.trim()).toBe('ЗЗ-їжа');
    expect(link.getAttribute('aria-label')).toBe('Показати лише ЗЗ-їжа');
    link.click();
    await settle();
    expect(TestBed.inject(Router).url).toContain('label=ZZ-food');
  });

  it('tells a label sum apart from another label with the same Ukrainian name', async () => {
    names = {
      categories: [aCategory('daily', 'sheet')],
      labels: [aLabel('ZZ-food', 'ЗЗ'), aLabel('ZZ-trip', 'ЗЗ')],
    };
    TestBed.inject(I18n).setLang('uk');
    await open('/transactions?category=daily&period=2026-11-16');

    expect(root().querySelector('.label-sums a')?.textContent.trim()).toBe('ЗЗ (ZZ-food)');
  });

  it('finds a translated category by its own title too', async () => {
    names = { categories: [aCategory('pot:ZZ-car', 'pot', null, 'ЗЗ-авто')], labels: [] };
    TestBed.inject(I18n).setLang('uk');
    await open('/transactions?q=zz-ca');

    expect(listRequests().at(-1)!.params.getAll('qc')).toEqual(['pot:ZZ-car']);
  });

  describe('a filter from the address whose list did not load', () => {
    const select = (name: string): HTMLSelectElement =>
      root().querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;
    const shown = (name: string): string => select(name).selectedOptions[0]!.textContent.trim();
    const titles = (name: string): string[] =>
      [...select(name).options].map((option) => option.textContent.trim());

    it('still names the category', async () => {
      failing.add('/api/names');
      await open('/transactions?category=daily&period=2026-11-16');
      expect(shown('category')).toBe('Everyday');

      await tryAgain();

      expect(shown('category')).toBe('Everyday');
      expect(titles('category').filter((title) => title === 'Everyday')).toHaveLength(1);
    });

    it('still names the label', async () => {
      failing.add('/api/names');
      await open('/transactions?label=ZZ-food&period=2026-11-16');
      expect(shown('label')).toBe('ZZ-food');

      await tryAgain();

      expect(shown('label')).toBe('ZZ-food');
      expect(titles('label')).toEqual(['All', 'ZZ-food']);
    });

    it('names the account by its number until the list has its name', async () => {
      storages = [aStorage({ id: 7, name: 'ZZ-wallet' })];
      failing.add('/api/storages');
      await open('/transactions?account=7&period=2026-11-16');
      expect(shown('account')).toBe('Account 7');

      await tryAgain();

      expect(shown('account')).toBe('ZZ-wallet');
      expect(titles('account')).toEqual(['All', 'ZZ-wallet']);
    });
  });
});
