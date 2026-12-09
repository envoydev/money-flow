import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Block, PeriodList } from '../../core/api/api-types';
import { CURRENCIES, aBlock, aPeriod } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { PeriodPage } from './period-page';

const LIST: PeriodList = {
  periods: [aPeriod({ start: '2026-11-16', end: '2026-12-15', records: 4 })],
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
  aBlock({
    name: 'daily',
    records: 2,
    totals: [total('UAH', { spend: 1250 }), total('USD', { spend: 300 })],
  }),
  aBlock({ name: 'ZZ-trip', kind: 'custom', totals: [total('UAH', { spend: 750 })] }),
  aBlock({ name: null, kind: 'none' }),
];

describe('PeriodPage summary and language', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const cards = (): string[] =>
    [...root().querySelectorAll('.summary-card')].map((c) =>
      [...c.children]
        .map((part) => part.textContent.trim())
        .join(' ')
        .replace(/\s+/g, ' '),
    );

  async function answer(url: string, body: unknown): Promise<void> {
    const request = await vi.waitFor(() => {
      TestBed.tick();
      return http.expectOne((req) => req.urlWithParams === url);
    });
    request.flush(body as object);
  }

  async function open(): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/', PeriodPage);
    await answer('/api/periods?today=2026-12-07', LIST);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: [] });
    await answer('/api/periods/2026-11-16/blocks', BLOCKS);
    await answer('/api/periods/2026-11-16/balances', [
      { kind: 'on_hand', label: 'ZZ-cash', amountMinor: 2000, currency: 'UAH' },
    ]);
    await answer('/api/periods/2026-11-16/check', {
      files: [
        {
          file: 'ZZ-november.xlsx',
          totals: { pass: 1, fail: 1, unverifiable: 0 },
          failing: [],
          openCells: 2,
          movedLate: 1,
        },
      ],
      changedInApp: 0,
    });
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
        provideRouter([{ path: '', component: PeriodPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('opens with one summary card per non-zero sum and currency', async () => {
    await open();

    expect(cards()).toEqual(['Income 5 000.00 UAH', 'Spend 20.00 UAH', 'Spend 3.00 USD']);
    expect(root().querySelector('.summary-card .summary-amount.spend-text')).not.toBeNull();
  });

  it('shows each category as a card with its icon', async () => {
    await open();

    const card = [...root().querySelectorAll('.block')].find((b) =>
      b.textContent.includes('ZZ-trip'),
    );
    expect(card?.querySelector('.icon-circle app-icon') ?? null).not.toBeNull();
    expect(root().querySelector('#blocks-title')?.textContent).toBe('Categories');
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open();

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Листопад 2026');
    expect(cards()[0]).toBe('Дохід 5 000.00 UAH');
    expectNoEnglish(root(), ['ZZ-trip', 'ZZ-cash']);
  });
});
