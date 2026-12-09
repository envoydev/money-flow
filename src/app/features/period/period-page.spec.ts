import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Block, PeriodCheck, PeriodList } from '../../core/api/api-types';
import { CURRENCIES, aBlock, aPeriod } from '../../../testing/api-fixtures';
import { PeriodPage } from './period-page';

const LIST: PeriodList = {
  periods: [
    aPeriod({ start: '2026-11-16', end: '2026-12-15', records: 4 }),
    aPeriod({ start: '2026-03-16', end: '2026-04-15', records: 2 }),
  ],
  current: { start: '2026-11-16', end: '2026-12-15' },
};

const total = (currency: string, sums: Partial<Block['totals'][number]>) => ({
  currency,
  income: 0,
  spend: 0,
  transfer: 0,
  carryOver: 0,
  planned: 0,
  ...sums,
});

const BLOCKS: Block[] = [
  aBlock({ name: 'income', records: 1, totals: [total('UAH', { income: 500000 })] }),
  aBlock({ name: 'daily', records: 2, totals: [total('UAH', { spend: 1250 })] }),
  aBlock({ name: 'pot:ZZ-a', kind: 'pot', totals: [total('UAH', { transfer: 100 })] }),
  aBlock({ name: 'ZZ a/b', kind: 'custom' }),
  aBlock({ name: null, kind: 'none' }),
];

const PASSING: PeriodCheck = {
  files: [
    {
      file: 'ZZ-november.xlsx',
      totals: { pass: 3, fail: 0, unverifiable: 0 },
      failing: [],
      openCells: 0,
      movedLate: 0,
    },
  ],
  changedInApp: 0,
};

describe('PeriodPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => root().textContent.replace(/\s+/g, ' ');
  const href = (name: string): string | null =>
    Array.from(root().querySelectorAll('a'))
      .find((a) => a.textContent.trim() === name)
      ?.getAttribute('href') ?? null;
  const getOne = (url: string) =>
    http.expectOne((req) => req.method === 'GET' && req.urlWithParams === url);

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

  async function open(
    url: string,
    start = '2026-11-16',
    blocks = BLOCKS,
    check = PASSING,
  ): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, PeriodPage);
    await answer('/api/periods?today=2026-12-07', LIST);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: [] });
    await answer(`/api/periods/${start}/blocks`, blocks);
    await answer(`/api/periods/${start}/balances`, [
      { kind: 'on_hand', label: 'ZZ-cash', amountMinor: 2000, currency: 'UAH' },
    ]);
    await answer(`/api/periods/${start}/check`, check);
    await settle();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: '', component: PeriodPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
  });

  it('opens the period that holds today, with its title and range', async () => {
    await open('/');

    expect(root().querySelector('h1')?.textContent.trim()).toBe('November 2026');
    expect(text()).toContain('16 Nov - 15 Dec');
  });

  it('lists the blocks in the API order with their names, counts and sums', async () => {
    await open('/');

    const names = Array.from(root().querySelectorAll('.block-name')).map((n) =>
      n.textContent.trim(),
    );
    expect(names).toEqual(['Income', 'Daily', 'Pot ZZ-a', 'ZZ a/b', 'No category']);
    expect(text()).toContain('Income 5 000.00 UAH');
    expect(text()).toContain('Spend 12.50 UAH');
  });

  it('links each block with its name encoded and the period kept', async () => {
    await open('/');

    expect(href('Pot ZZ-a')).toBe('/block/pot:ZZ-a?period=2026-11-16');
    expect(href('ZZ a/b')).toBe('/block/ZZ%20a%2Fb?period=2026-11-16');
    expect(href('No category')).toBe('/block/-?period=2026-11-16');
  });

  it('lists the balances and links Income, Expected and Add a record', async () => {
    await open('/');

    expect(text()).toContain('ZZ-cash');
    expect(text()).toContain('20.00 UAH');
    expect(href('Income')).toBe('/block/income?period=2026-11-16');
    expect(href('Expected')).toBe('/expected?period=2026-11-16');
    expect(href('Add a record')).toBe('/records/new?period=2026-11-16');
  });

  it('opens the period of ?month from the year page', async () => {
    await open('/?month=2026-03', '2026-03-16');

    expect(root().querySelector('h1')?.textContent.trim()).toBe('March 2026');
  });

  it('says all totals match when none differ and no cell waits', async () => {
    await open('/');

    expect(text()).toContain('All 3 totals match your workbooks');
  });

  it('says how many totals differ and how many cells wait, linking to the check', async () => {
    await open('/', '2026-11-16', BLOCKS, {
      files: [
        {
          ...PASSING.files[0]!,
          totals: { pass: 2, fail: 1, unverifiable: 0 },
          openCells: 4,
          movedLate: 2,
        },
      ],
      changedInApp: 0,
    });
    expect(text()).toContain('1 totals differ, 4 cells to settle');
    expect(text()).toContain(
      "2 records dated after this sheet's end are shown in the period of their date",
    );
    expect(root().querySelector('a.check-link')?.getAttribute('href')).toBe(
      '/check?period=2026-11-16',
    );
  });

  it('says so when the period has no records', async () => {
    await open('/', '2026-11-16', []);

    expect(text()).toContain('No records in this period yet');
  });
});
