import { provideHttpClient } from '@angular/common/http';
import { BreakpointObserver, type BreakpointState } from '@angular/cdk/layout';
import { BehaviorSubject } from 'rxjs';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatTableHarness } from '@angular/material/table/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { problemText } from '../../core/api/api-error';
import type { MoneyRecord, RecordPage, YearTotals } from '../../core/api/api-types';
import { CURRENCIES, aRecord, aStorage, aTotal } from '../../../testing/api-fixtures';
import { RecordForm } from './record-form';
import { RecordList } from './record-list';
import { RecordsPage } from './records-page';

const MARCH_URL = '/api/records?limit=50&month=2026-03';
const TOTALS_URL = '/api/totals?year=2026';

const YEAR: YearTotals = {
  year: 2026,
  months: [
    {
      month: '2026-03',
      totals: [
        aTotal({ currency: 'UAH', incomeMinor: 100000, spendMinor: 25000 }),
        aTotal({ currency: 'USD', incomeMinor: 0, spendMinor: 1250 }),
      ],
    },
  ],
  totals: [],
};

describe('RecordsPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;
  let narrow: BehaviorSubject<BreakpointState>;

  const setNarrow = (matches: boolean) => narrow.next({ matches, breakpoints: {} });

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => root().textContent;
  const button = (name: RegExp): HTMLButtonElement => {
    const found = Array.from(root().querySelectorAll('button')).find((candidate) =>
      name.test(candidate.textContent),
    );
    if (!found) throw new Error(`no button matching ${name}`);
    return found;
  };
  const link = (name: RegExp): HTMLAnchorElement => {
    const found = Array.from(root().querySelectorAll('a')).find((candidate) =>
      name.test(candidate.textContent),
    );
    if (!found) throw new Error(`no link matching ${name}`);
    return found;
  };
  const component = <T>(type: new (...args: never[]) => T): T =>
    harness.routeDebugElement?.query(By.directive(type)).componentInstance as T;

  const getOne = (url: string) =>
    http.expectOne((req) => req.method === 'GET' && req.urlWithParams === url);

  async function settle(): Promise<void> {
    await harness.fixture.whenStable();
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  async function flushWhenAsked(url: string, body: RecordPage | YearTotals): Promise<void> {
    await vi.waitFor(() => {
      TestBed.tick();
      getOne(url).flush(body);
    });
    await settle();
  }

  async function flushMonthReload(records: RecordPage): Promise<void> {
    await vi.waitFor(() => {
      TestBed.tick();
      getOne(MARCH_URL).flush(records);
    });
    await flushWhenAsked(TOTALS_URL, YEAR);
  }

  async function open(
    url = '/?month=2026-03',
    records: RecordPage = page([]),
    recordsUrl = MARCH_URL,
    totalsUrl = TOTALS_URL,
  ): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, RecordsPage);
    TestBed.tick();
    getOne('/api/currencies').flush({ items: CURRENCIES });
    getOne('/api/storages').flush({ items: [aStorage({ id: 2, name: 'Bank' })] });
    getOne(recordsUrl).flush(records);
    getOne(totalsUrl).flush(YEAR);
    await settle();
  }

  const page = (items: MoneyRecord[], nextCursor: string | null = null): RecordPage => ({
    items,
    nextCursor,
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 4, 10, 12, 0));
    narrow = new BehaviorSubject<BreakpointState>({ matches: false, breakpoints: {} });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: '', component: RecordsPage }]),
        { provide: BreakpointObserver, useValue: { observe: () => narrow } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
  });

  describe('one month at a time', () => {
    it('requests the month records and the year totals and shows the month totals per currency', async () => {
      await open();
      expect(text()).toContain('March 2026');
      const totals = root().querySelector('.totals');
      expect(totals?.textContent).toContain('UAH');
      expect(totals?.textContent).toContain('1\u00a0000.00');
      expect(totals?.textContent).toContain('250.00');
      expect(totals?.textContent).toContain('750.00');
      expect(totals?.textContent).toContain('-12.50');
    });

    it('says when the month has no income or spend', async () => {
      harness = await RouterTestingHarness.create();
      await harness.navigateByUrl('/?month=2026-07', RecordsPage);
      TestBed.tick();
      getOne('/api/currencies').flush({ items: CURRENCIES });
      getOne('/api/storages').flush({ items: [] });
      getOne('/api/records?limit=50&month=2026-07').flush(page([]));
      getOne(TOTALS_URL).flush(YEAR);
      await settle();
      expect(text()).toContain('No income or spend this month');
    });

    it('links the previous and next month and the year', async () => {
      await open();
      expect(link(/Previous month/).getAttribute('href')).toBe('/?month=2026-02');
      expect(link(/Next month/).getAttribute('href')).toBe('/?month=2026-04');
      expect(link(/Year 2026/).getAttribute('href')).toBe('/year?year=2026');
    });

    it('falls back to the current month for a malformed month', async () => {
      await open(
        '/?month=bad',
        page([]),
        '/api/records?limit=50&month=2026-05',
        '/api/totals?year=2026',
      );
      expect(text()).toContain('May 2026');
    });

    it('loads the other month when the link is followed', async () => {
      await open();
      link(/Previous month/).click();
      await flushWhenAsked('/api/records?limit=50&month=2026-02', page([]));
      expect(text()).toContain('February 2026');
      http.expectNone(TOTALS_URL);
    });

    it('requests the other year totals when the month crosses the year', async () => {
      harness = await RouterTestingHarness.create();
      await harness.navigateByUrl('/?month=2026-01', RecordsPage);
      TestBed.tick();
      getOne('/api/currencies').flush({ items: CURRENCIES });
      getOne('/api/storages').flush({ items: [] });
      getOne('/api/records?limit=50&month=2026-01').flush(page([]));
      getOne(TOTALS_URL).flush(YEAR);
      await settle();
      link(/Previous month/).click();
      await vi.waitFor(() => {
        TestBed.tick();
        getOne('/api/records?limit=50&month=2025-12').flush(page([]));
      });
      await flushWhenAsked('/api/totals?year=2025', { year: 2025, months: [], totals: [] });
      expect(text()).toContain('December 2025');
    });

    it('keeps Load more focusable and marked busy while the next page loads', async () => {
      await open('/?month=2026-03', page([aRecord({ id: 1 })], 'c1'));
      const more = button(/Load more/);
      more.focus();
      more.click();
      await settle();
      expect(more.disabled).toBe(false);
      expect(more.getAttribute('aria-disabled')).toBe('true');
      expect(document.activeElement).toBe(more);
      getOne('/api/records?limit=50&cursor=c1&month=2026-03').flush(page([]));
      await settle();
    });

    it('sends no Load more request while the month reloads', async () => {
      await open('/?month=2026-03', page([aRecord({ id: 1 })], 'c1'));
      component(RecordForm).reloadRequested.emit();
      TestBed.tick();
      harness.fixture.detectChanges();
      button(/Load more/).click();
      TestBed.tick();
      http.expectNone('/api/records?limit=50&cursor=c1&month=2026-03');
      await flushMonthReload(page([aRecord({ id: 1 })], 'c1'));
    });

    it('passes the month to Load more with the cursor', async () => {
      await open('/?month=2026-03', page([aRecord({ id: 1, label: 'Coffee' })], 'c1'));
      button(/Load more/).click();
      getOne('/api/records?limit=50&cursor=c1&month=2026-03').flush(
        page([aRecord({ id: 2, label: 'Rent' })]),
      );
      await settle();
      expect(root().querySelectorAll('app-record-list li')).toHaveLength(2);
      expect(text()).not.toContain('Load more');
    });

    it('moves focus to the History heading when the last page takes Load more away', async () => {
      await open('/?month=2026-03', page([aRecord({ id: 1 })], 'c1'));
      const more = button(/Load more/);
      more.focus();
      more.click();
      getOne('/api/records?limit=50&cursor=c1&month=2026-03').flush(page([aRecord({ id: 2 })]));
      await settle();
      await vi.waitFor(() =>
        expect(document.activeElement).toBe(root().querySelector('#history-heading')),
      );
    });

    it('keeps focus on Load more while more pages remain', async () => {
      await open('/?month=2026-03', page([aRecord({ id: 1 })], 'c1'));
      const more = button(/Load more/);
      more.focus();
      more.click();
      getOne('/api/records?limit=50&cursor=c1&month=2026-03').flush(
        page([aRecord({ id: 2 })], 'c2'),
      );
      await settle();
      expect(document.activeElement).toBe(button(/Load more/));
    });

    it('requests the totals again after a record is added', async () => {
      await open();
      component(RecordForm).created.emit(aRecord({ id: 2, periodStart: '2026-03-04' }));
      await flushMonthReload(page([aRecord({ id: 2 })]));
      expect(root().querySelector('[role="status"]')?.textContent).toContain('Record added.');
    });

    it('names the month a record went to when it is not the month shown', async () => {
      await open();
      component(RecordForm).created.emit(aRecord({ id: 2, periodStart: '2026-04-02' }));
      await flushMonthReload(page([]));
      expect(root().querySelector('[role="status"]')?.textContent).toContain(
        'Record added to April 2026.',
      );
      expect(link(/Show April 2026/).getAttribute('href')).toBe('/?month=2026-04');
    });

    it('feeds the storages to the form and their names to the list', async () => {
      await open('/?month=2026-03', page([aRecord({ id: 1, storageId: 2 })]));
      expect(component(RecordForm).storages()).toEqual([aStorage({ id: 2, name: 'Bank' })]);
      expect(root().querySelector('app-record-list .storage')?.textContent).toContain('Bank');
    });
  });

  describe('the layout by screen width', () => {
    const before = (first: string, second: string) => {
      const a = root().querySelector(first);
      const b = root().querySelector(second);
      if (!a || !b) throw new Error(`missing ${first} or ${second}`);
      return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    };

    it('puts Add a record before the totals on a narrow screen', async () => {
      setNarrow(true);
      await open();
      expect(before('#add-heading', '#totals-heading')).toBe(true);
    });

    it('puts the totals before Add a record on a wide screen', async () => {
      await open();
      expect(before('#totals-heading', '#add-heading')).toBe(true);
    });

    it('keeps the same form, and what was typed, when the screen turns wide', async () => {
      setNarrow(true);
      await open();
      const form = root().querySelector('app-record-form');
      setNarrow(false);
      await settle();
      expect(root().querySelector('app-record-form')).toBe(form);
      expect(before('#totals-heading', '#add-heading')).toBe(true);
    });

    it('lets the totals table scroll sideways on its own', async () => {
      await open();
      expect(root().querySelector('.table-scroll table')).not.toBeNull();
    });
  });

  describe('the list version the form clears its alert on', () => {
    it('stays on the last loaded page when a reload fails and moves on a good one', async () => {
      const first = page([aRecord({ id: 1 })]);
      await open('/?month=2026-03', first);
      expect(component(RecordForm).listVersion()).toEqual(first);
      const loaded = component(RecordForm).listVersion();

      component(RecordForm).reloadRequested.emit();
      await vi.waitFor(() => {
        TestBed.tick();
        getOne(MARCH_URL).error(new ProgressEvent('error'));
      });
      await flushWhenAsked(TOTALS_URL, YEAR);
      expect(component(RecordForm).listVersion()).toBe(loaded);

      component(RecordForm).reloadRequested.emit();
      const next = page([aRecord({ id: 2 })]);
      await flushMonthReload(next);
      expect(component(RecordForm).listVersion()).toEqual(next);
      expect(component(RecordForm).listVersion()).not.toBe(loaded);
    });
  });

  it('offers only storages not archived in the form but still names archived ones in the list', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/?month=2026-03', RecordsPage);
    TestBed.tick();
    getOne('/api/currencies').flush({ items: CURRENCIES });
    getOne('/api/storages').flush({
      items: [
        aStorage({ id: 2, name: 'Bank' }),
        aStorage({ id: 3, name: 'Closed bank', archived: true }),
      ],
    });
    getOne(MARCH_URL).flush(page([aRecord({ id: 1, storageId: 3 })]));
    getOne(TOTALS_URL).flush(YEAR);
    await settle();
    expect(
      component(RecordForm)
        .storages()
        .map((s) => s.name),
    ).toEqual(['Bank']);
    expect(root().querySelector('app-record-list .storage')?.textContent).toContain('Closed bank');
  });

  it('renders the rows once currencies and the first page arrive', async () => {
    await open(
      '/?month=2026-03',
      page([aRecord({ id: 1, label: 'Coffee' }), aRecord({ id: 2, label: 'Rent' })]),
    );
    expect(root().querySelectorAll('app-record-list li')).toHaveLength(2);
    expect(text()).toContain('Coffee');
    expect(root().querySelector('app-record-form')).not.toBeNull();
  });

  it('shows the empty state when the month has no records', async () => {
    await open();
    expect(text()).toContain('No records this month - add one above.');
  });

  it('shows an alert when the first page fails', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/?month=2026-03', RecordsPage);
    TestBed.tick();
    getOne('/api/currencies').flush({ items: CURRENCIES });
    getOne('/api/storages').flush({ items: [] });
    getOne(TOTALS_URL).flush(YEAR);
    getOne(MARCH_URL).flush(
      { error: { code: 'rate_limited', message: 'x' } },
      { status: 429, statusText: 'Too Many Requests' },
    );
    await settle();
    expect(root().querySelector('.history [role="alert"]')?.textContent).toContain(
      problemText('rate_limited'),
    );
  });

  it('shows the network text when the first page cannot be reached', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/?month=2026-03', RecordsPage);
    TestBed.tick();
    getOne('/api/currencies').flush({ items: CURRENCIES });
    getOne('/api/storages').flush({ items: [] });
    getOne(TOTALS_URL).flush(YEAR);
    getOne(MARCH_URL).error(new ProgressEvent('error'));
    await settle();
    expect(root().querySelector('.history [role="alert"]')?.textContent).toContain(
      problemText('network'),
    );
  });

  it('sends DELETE on confirm, then fetches a fresh month and its totals and says so', async () => {
    await open('/?month=2026-03', page([aRecord({ id: 7, label: 'Coffee' })]));
    component(RecordList).deleteConfirmed.emit(7);
    const del = http.expectOne('/api/records/7');
    expect(del.request.method).toBe('DELETE');
    del.flush(null, { status: 204, statusText: 'No Content' });
    await flushMonthReload(page([]));
    expect(root().querySelector('[role="status"]')?.textContent).toContain('deleted');
    expect(text()).toContain('No records this month');
  });

  it('moves focus to the History heading when a delete is confirmed', async () => {
    await open('/?month=2026-03', page([aRecord({ id: 7 })]));
    component(RecordList).deleteConfirmed.emit(7);
    expect(document.activeElement?.id).toBe('history-heading');
    http.expectOne('/api/records/7').flush(null, { status: 204, statusText: 'No Content' });
    await flushMonthReload(page([]));
    expect(document.activeElement?.id).toBe('history-heading');
  });

  it('treats a 404 on delete as already gone and reloads', async () => {
    await open('/?month=2026-03', page([aRecord({ id: 7 })]));
    component(RecordList).deleteConfirmed.emit(7);
    http
      .expectOne('/api/records/7')
      .flush(
        { error: { code: 'not_found', message: 'x' } },
        { status: 404, statusText: 'Not Found' },
      );
    await flushMonthReload(page([]));
    expect(root().querySelector('[role="alert"]')).toBeNull();
  });

  it('shows an alert and does not reload when delete fails otherwise', async () => {
    await open('/?month=2026-03', page([aRecord({ id: 7 })]));
    component(RecordList).deleteConfirmed.emit(7);
    http
      .expectOne('/api/records/7')
      .flush(
        { error: { code: 'internal', message: 'x' } },
        { status: 500, statusText: 'Server Error' },
      );
    await settle();
    expect(root().querySelector('[role="alert"]')?.textContent).toContain('Something went wrong');
  });

  it('fetches a fresh month when the form asks for a reload', async () => {
    await open('/?month=2026-03', page([aRecord({ id: 1 })]));
    component(RecordForm).reloadRequested.emit();
    await flushMonthReload(page([aRecord({ id: 1 }), aRecord({ id: 2 })]));
    expect(root().querySelectorAll('app-record-list li')).toHaveLength(2);
  });

  it('shows the month totals in a Material table and the month bar and Load more as Material buttons', async () => {
    await open('/?month=2026-03', page([aRecord({ id: 1 })], 'c1'));
    const loader = TestbedHarnessEnvironment.loader(harness.fixture);
    const table = await loader.getHarness(MatTableHarness.with({ ancestor: '.totals' }));
    const rows = await table.getRows();
    expect(await Promise.all(rows.map(async (row) => (await row.host()).text()))).toEqual([
      'UAH1\u00a0000.00250.00750.00',
      'USD0.0012.50-12.50',
    ]);
    const bar = await loader.getAllHarnesses(MatButtonHarness.with({ ancestor: '.month-bar' }));
    expect(await Promise.all(bar.map((link) => link.getText()))).toEqual([
      'Previous month',
      'Next month',
      'Year 2026',
    ]);
    expect(await loader.getHarness(MatButtonHarness.with({ text: 'Load more' }))).toBeTruthy();
  });
});
