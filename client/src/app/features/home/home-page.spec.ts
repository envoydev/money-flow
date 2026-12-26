import { provideHttpClient, type HttpParams } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  CURRENCIES,
  aPeriodCategory,
  aPeriod,
  aRecord,
  aBalance,
  aStorage,
} from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import type { Bill } from '../../core/api/bills-api';
import type { Budget } from '../../core/api/budget-api';
import type { Sums } from '../../core/api/records-query';
import { AddOpener } from '../../core/add-opener';
import { I18n } from '../../core/i18n/i18n';
import { HomePage } from './home-page';

const START = '2026-12-16';

const sums = (currency: string, overrides: Partial<Sums>): Sums => ({
  currency,
  incomeMinor: 0,
  spendMinor: 0,
  savedMinor: 0,
  takenMinor: 0,
  setAsideMinor: 0,
  carriedMinor: 0,
  plannedMinor: 0,
  ...overrides,
});

const PERIODS = {
  periods: [
    aPeriod({ start: START, end: '2027-01-15' }),
    aPeriod({ start: '2026-11-16', end: '2026-12-15' }),
  ],
  current: { start: START, end: '2027-01-15' },
};

const SUMMARY = {
  count: 9,
  totals: [
    sums('UAH', {
      incomeMinor: 4750000,
      spendMinor: 1728300,
      savedMinor: 300000,
      plannedMinor: 431000,
    }),
    sums('USD', { incomeMinor: 50000 }),
  ],
};

const HISTORY = {
  items: [
    {
      start: '2026-11-16',
      end: '2026-12-15',
      totals: [sums('UAH', { incomeMinor: 5550000, spendMinor: 3983500, savedMinor: 300000 })],
    },
    { start: START, end: '2027-01-15', totals: SUMMARY.totals },
  ],
};

const spend = (name: string, minor: number) =>
  aPeriodCategory({
    name,
    totals: [{ currency: 'UAH', income: 0, spend: minor, transfer: 0, carryOver: 0, planned: 0 }],
  });

const CATEGORIES = [
  spend('mandatory', 1200000),
  spend('ZZ-Gifts', 181800),
  spend('ZZ-Health', 173600),
  spend('daily', 118300),
  spend('subscriptions', 29800),
  spend('ZZ-Cafe', 24800),
  aPeriodCategory({ name: 'income', totals: [] }),
];

const BUDGET: Budget = {
  month: '2026-12',
  period: { start: START, end: '2027-01-15' },
  lines: [
    {
      category: 'ZZ-Health',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: 100000,
      spentMinor: 173600,
    },
    {
      category: 'mandatory',
      categoryKind: 'sheet',
      currency: 'UAH',
      plannedMinor: 1350000,
      spentMinor: 1200000,
    },
    {
      category: 'ZZ-Cafe',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: 150000,
      spentMinor: 24800,
    },
    {
      category: 'daily',
      categoryKind: 'sheet',
      currency: 'UAH',
      plannedMinor: 1200000,
      spentMinor: 118300,
    },
    {
      category: 'ZZ-Gifts',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: 500000,
      spentMinor: 1000,
    },
    {
      category: 'ZZ-Free',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: null,
      spentMinor: 5000,
    },
    {
      category: 'ZZ-Dollar',
      categoryKind: 'custom',
      currency: 'USD',
      plannedMinor: 1000,
      spentMinor: 999,
    },
  ],
};

const bill = (
  id: number,
  note: string,
  day: string,
  minor: number,
  status: Bill['status'],
): Bill => ({
  ...aRecord({
    id,
    note,
    occurredOn: day,
    amountMinor: minor,
    currency: 'UAH',
    direction: 'planned',
  }),
  status,
  paidOn: null,
});

const BILLS = [
  bill(1, 'ZZ-Early', '2026-12-17', 10000, 'to_pay'),
  bill(2, 'Winter tyres', '2026-12-19', 260000, 'overdue'),
  bill(3, 'ZZ-Power', '2026-12-28', 98000, 'to_pay'),
  bill(4, 'ZZ-Water', '2026-12-28', 41000, 'to_pay'),
  bill(5, 'ZZ-Internet', '2027-01-05', 32000, 'to_pay'),
  bill(6, 'ZZ-Later', '2027-01-10', 5000, 'to_pay'),
  bill(7, 'ZZ-Beyond', '2027-01-12', 5000, 'to_pay'),
  bill(8, 'ZZ-Done', '2026-12-18', 5000, 'paid'),
  bill(9, 'ZZ-Aside', '2026-12-18', 5000, 'set_aside'),
];

const RECENT = {
  items: [
    aRecord({
      id: 11,
      note: 'ZZ-Household',
      category: 'daily',
      currency: 'UAH',
      amountMinor: 60000,
      occurredOn: '2026-12-21',
    }),
    aRecord({
      id: 12,
      note: 'ZZ-Salary',
      category: 'income',
      direction: 'income',
      currency: 'UAH',
      amountMinor: 300000,
      occurredOn: '2026-12-20',
    }),
  ],
  nextCursor: null,
};

const STORAGES = {
  items: [
    aStorage({
      id: 1,
      name: 'ZZ-Card',
      balances: [aBalance({ currency: 'UAH', amountMinor: 2189550 })],
    }),
    aStorage({
      id: 2,
      name: 'ZZ-Wallet',
      balances: [aBalance({ currency: 'UAH', amountMinor: 412000 })],
    }),
    aStorage({
      id: 3,
      name: 'ZZ-Box',
      balances: [aBalance({ currency: 'USD', amountMinor: 150000 })],
    }),
    aStorage({
      id: 4,
      name: 'ZZ-Old',
      archived: true,
      balances: [aBalance({ currency: 'UAH', amountMinor: 999900 })],
    }),
  ],
};

const ALLOWED = [
  'ZZ-Gifts',
  'ZZ-Health',
  'ZZ-Cafe',
  'ZZ-Card',
  'ZZ-Wallet',
  'ZZ-Box',
  'ZZ-Early',
  'ZZ-Power',
  'ZZ-Water',
  'ZZ-Internet',
  'ZZ-Later',
  'ZZ-Household',
  'ZZ-Salary',
  'ZZ-cash',
  'Winter tyres',
];

type Answers = Record<string, unknown>;

function filled(overrides: Answers = {}): Answers {
  return {
    '/api/periods': PERIODS,
    '/api/currencies': { items: CURRENCIES },
    '/api/records/summary': SUMMARY,
    '/api/totals/periods': HISTORY,
    [`/api/periods/${START}/categories`]: CATEGORIES,
    [`/api/periods/${START}/balances`]: [],
    '/api/budget': BUDGET,
    '/api/storages': STORAGES,
    '/api/bills': { items: BILLS },
    '/api/records': RECENT,
    '/api/names': { categories: [], labels: [] },
    ...overrides,
  };
}

describe('HomePage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;
  let recentParams: HttpParams | undefined;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => root().textContent.replace(/\s+/g, ' ');
  const card = (title: string): HTMLElement =>
    [...root().querySelectorAll<HTMLElement>('section')].find(
      (section) => section.querySelector('h2')?.textContent.trim() === title,
    )!;
  const cardText = (title: string): string => card(title).textContent.replace(/\s+/g, ' ');

  /** Answers requests round by round and leaves the others open, so a loading state can be read. */
  async function rounds(answers: Answers, failing: readonly string[] = []): Promise<void> {
    for (let round = 0; round < 6; round++) {
      TestBed.tick();
      await new Promise((resolve) => setTimeout(resolve, 0));
      for (const [url, body] of Object.entries(answers)) {
        for (const request of http.match((req) => req.url === url)) {
          if (url === '/api/records') recentParams = request.request.params;
          request.flush(body as object);
        }
      }
      for (const url of failing) {
        for (const request of http.match((req) => req.url === url)) {
          request.flush({}, { status: 500, statusText: 'Failed' });
        }
      }
    }
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  /** Answers every request the page makes, round by round, because a card asks only once the period is known. */
  async function pump(answers: Answers, failing: readonly string[] = []): Promise<void> {
    await rounds(answers, failing);
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();
  }

  async function open(answers: Answers = filled(), failing: readonly string[] = []): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/', HomePage);
    await pump(answers, failing);
  }

  /** Opens the page while the `unanswered` requests are still open. */
  async function openWaiting(answers: Answers, unanswered: string): Promise<TestRequest[]> {
    const rest = { ...answers };
    delete rest[unanswered];
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/', HomePage);
    await rounds(rest);
    return http.match((req) => req.url === unanswered);
  }

  const alerts = (): HTMLElement[] => [...root().querySelectorAll<HTMLElement>('[role="alert"]')];
  const without = (url: string, overrides: Answers = {}): Answers => {
    const answers = filled(overrides);
    delete answers[url];
    return answers;
  };
  async function retry(within: HTMLElement): Promise<TestRequest[]> {
    within.querySelector('button')!.click();
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    return http.match(() => true);
  }

  beforeEach(() => {
    recentParams = undefined;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 21, 12, 0));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: '', component: HomePage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('shows what is left and what is left after bills, in the main currency only', async () => {
    await open();

    expect(cardText('Left to spend')).toContain('27 217.00 UAH');
    expect(cardText('Left to spend')).toContain('22 907.00 UAH');
    expect(cardText('Left to spend')).not.toContain('27 717.00');
    expect(cardText('Left to spend')).toContain('500.00 USD');
    expect(cardText('Money in')).toContain('47 500.00 UAH');
    expect(cardText('Money in')).toContain('55 500.00 UAH');
    expect(cardText('Money in')).toContain('500.00 USD');
    expect(cardText('Money out')).toContain('17 283.00 UAH');
    expect(cardText('Money out')).not.toContain('USD');
    expect(cardText('Put into savings')).toContain('3 000.00 UAH');
  });

  it('shows money taken from savings on its own line, with no minus', async () => {
    await open(
      filled({
        '/api/records/summary': {
          count: 2,
          totals: [sums('UAH', { incomeMinor: 500000, savedMinor: 100000, takenMinor: 250000 })],
        },
      }),
    );

    expect(cardText('Put into savings')).toContain('1 000.00 UAH');
    expect(cardText('Put into savings')).toContain('taken out: 2 500.00 UAH');
    expect(cardText('Put into savings')).not.toContain('-');
    expect(cardText('Left to spend')).toContain('6 500.00 UAH');
  });

  it('opens the Add form from the three quick actions', async () => {
    await open();
    const opener = TestBed.inject(AddOpener);

    const names = ['Spend', 'Income', 'Move'];
    const tabs = ['spend', 'income', 'move'];
    names.forEach((name, index) => {
      [...card('Left to spend').querySelectorAll('button')]
        .find((button) => button.textContent.trim() === name)!
        .click();
      expect(opener.request()?.tab).toBe(tabs[index]);
    });
  });

  const quickSpend = (): void =>
    [...card('Left to spend').querySelectorAll('button')]
      .find((button) => button.textContent.trim() === 'Spend')!
      .click();

  it('names no period for a quick action in the current one', async () => {
    await open();

    quickSpend();

    expect(TestBed.inject(AddOpener).request()).toEqual({ tab: 'spend' });
  });

  it('names a past period for a quick action', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/?period=2026-11-16', HomePage);
    await pump(
      filled({
        '/api/periods/2026-11-16/categories': CATEGORIES,
        '/api/periods/2026-11-16/balances': [],
      }),
    );

    quickSpend();

    expect(TestBed.inject(AddOpener).request()).toEqual({ tab: 'spend', period: '2026-11-16' });
  });

  it('asks for the next payments with the new day when the tab is shown again', async () => {
    await open();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');

    vi.setSystemTime(new Date(2026, 11, 22, 8, 0));
    document.dispatchEvent(new Event('visibilitychange'));
    TestBed.tick();
    const asked = http.match((req) => req.url === '/api/bills');

    expect(asked.map((req) => req.request.params.get('today'))).toEqual(['2026-12-22']);
    asked.forEach((req) => req.flush(filled()['/api/bills'] as object));
    await pump(filled());
  });

  it('draws the cash flow of six periods as paired bars', async () => {
    await open();

    expect(card('Cash flow').querySelectorAll('.group')).toHaveLength(2);
    const first = card('Cash flow').querySelector('.group')?.getAttribute('aria-label');
    expect(first?.replace(/\s+/g, ' ')).toContain('55 500.00 UAH');
  });

  it('says an empty period is empty and offers Add', async () => {
    await open(
      filled({
        '/api/records/summary': { count: 0, totals: [] },
        [`/api/periods/${START}/categories`]: [],
        '/api/budget': { ...BUDGET, lines: [] },
        '/api/storages': { items: [] },
        '/api/bills': { items: [] },
        '/api/records': { items: [], nextCursor: null },
      }),
    );

    expect(text()).toContain('Nothing is recorded in this period yet.');
    const add = [...root().querySelectorAll('button')].find((b) => b.textContent.trim() === 'Add');
    add!.click();
    expect(TestBed.inject(AddOpener).request()?.tab).toBe('spend');
  });

  it('shows each category with its whole percent of what went out', async () => {
    await open();

    expect(cardText('Spending by category')).toContain('Fixed bills');
    expect(cardText('Spending by category')).toContain('69%');
    const link = [...card('Spending by category').querySelectorAll('a')].find((a) =>
      a.textContent.includes('Fixed bills'),
    );
    expect(link?.getAttribute('href')).toBe(`/transactions?category=mandatory&period=${START}`);
  });

  it('shows the four fullest plans and says in words when one is over', async () => {
    await open();

    expect(cardText('Budget left')).toContain('over by 736.00 UAH');
    expect(card('Budget left').querySelectorAll('app-progress-row')).toHaveLength(4);
    expect(cardText('Budget left')).not.toContain('ZZ-Free');
    expect(cardText('Budget left')).not.toContain('ZZ-Dollar');
  });

  it('totals the accounts per currency and leaves out an archived one', async () => {
    await open();

    expect(cardText('My accounts')).toContain('26 015.50 UAH');
    expect(cardText('My accounts')).toContain('1 500.00 USD');
    expect(cardText('My accounts')).toContain('ZZ-Wallet');
    expect(cardText('My accounts')).not.toContain('ZZ-Old');
  });

  it('with no account shows the sheet balances and the first-account button', async () => {
    await open(
      filled({
        '/api/storages': { items: [] },
        [`/api/periods/${START}/balances`]: [
          { kind: 'on_hand', name: 'ZZ-cash', amountMinor: 100000, currency: 'UAH' },
        ],
      }),
    );

    expect(cardText('My accounts')).toContain('Add your first account');
    expect(cardText('My accounts')).toContain('ZZ-cash');
    expect(cardText('My accounts')).toContain('1 000.00 UAH');
  });

  const allArchived = (): Answers =>
    filled({
      '/api/storages': { items: [aStorage({ id: 1, name: 'ZZ-Old', archived: true })] },
    });

  it('with only archived accounts says so, with no sheet balances or first-account button', async () => {
    await open(allArchived());

    expect(cardText('My accounts')).toContain('All your accounts are archived.');
    expect(cardText('My accounts')).not.toContain('No accounts yet');
    expect(cardText('My accounts')).not.toContain('Add your first account');
    expect(card('My accounts').querySelector('a[href="/accounts"]')).not.toBeNull();
  });

  it('says in Ukrainian that every account is archived', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open(allArchived());

    expect(text()).toContain('Усі рахунки в архіві.');
    expectNoEnglish(root(), ALLOWED);
  });

  it('lists overdue bills first, then by day, five at most, never a paid one', async () => {
    await open();

    const rows = [...card('Next payments').querySelectorAll('li')].map((li) =>
      li.textContent.replace(/\s+/g, ' '),
    );
    expect(rows).toHaveLength(5);
    expect(rows[0]).toContain('Winter tyres');
    expect(rows[0]).toContain('19 Dec');
    expect(rows[0]).toContain('Overdue');
    expect(rows[1]).toContain('ZZ-Early');
    expect(cardText('Next payments')).not.toContain('ZZ-Done');
    expect(cardText('Next payments')).not.toContain('ZZ-Aside');
    expect(cardText('Next payments')).not.toContain('ZZ-Beyond');
  });

  it('asks for the five latest records that are done', async () => {
    await open();

    expect(recentParams?.get('planned')).toBe('no');
    expect(recentParams?.get('limit')).toBe('5');
    expect(recentParams?.get('period')).toBe(START);
    expect(cardText('Recent transactions')).toContain('ZZ-Household');
    expect(cardText('Recent transactions')).toContain('Withdraw');
    expect(cardText('Recent transactions')).toContain('3 000.00 UAH');
    expect(cardText('Recent transactions')).toContain('Deposit');
    expect(cardText('Recent transactions')).not.toMatch(/-\d/);
  });

  it('gives every list its own empty sentence', async () => {
    await open(
      filled({
        [`/api/periods/${START}/categories`]: [],
        '/api/budget': { ...BUDGET, lines: [] },
        '/api/storages': { items: [] },
        '/api/bills': { items: [] },
        '/api/records': { items: [], nextCursor: null },
      }),
    );

    expect(cardText('Spending by category')).toContain('Nothing was spent in this period yet.');
    expect(cardText('Budget left')).toContain('No plan for this month yet.');
    expect(cardText('Next payments')).toContain('No payments are waiting.');
    expect(cardText('Recent transactions')).toContain('No records in this period yet.');
  });

  it('lets one card fail alone and try again', async () => {
    const answers = filled();
    delete answers['/api/bills'];
    await open(answers, ['/api/bills']);

    expect(cardText('Next payments')).toContain('could not be loaded');
    expect(cardText('Recent transactions')).toContain('ZZ-Household');
    [...card('Next payments').querySelectorAll('button')]
      .find((b) => b.textContent.trim() === 'Try again')!
      .click();
    await pump({ '/api/bills': { items: BILLS } });

    expect(cardText('Next payments')).toContain('Winter tyres');
  });

  it('shows one alert and no amount when the currencies failed, and asks only them again', async () => {
    await open(without('/api/currencies'), ['/api/currencies']);

    expect(alerts()).toHaveLength(1);
    expect(root().querySelector('app-recent-card')).toBeNull();
    expect(text()).not.toContain('UAH');

    const sent = await retry(alerts()[0]!);
    expect(sent.map((r) => r.request.url)).toEqual(['/api/currencies']);
    sent[0]!.flush({ items: CURRENCIES });
    await pump(filled());

    expect(cardText('Left to spend')).toContain('27 217.00 UAH');
  });

  it('shows no amount and no card while the currencies are on their way', async () => {
    const [currencies] = await openWaiting(filled(), '/api/currencies');

    expect(root().querySelector('app-recent-card')).toBeNull();
    expect(text()).toContain('Loading…');

    currencies!.flush({ items: CURRENCIES });
    await pump(filled());
  });

  it('keeps Budget left loading, not empty, while the summary is on its way', async () => {
    const answers = without('/api/budget');
    const [summary] = await openWaiting(answers, '/api/records/summary');
    const budget = http.match((req) => req.url === '/api/budget');

    expect(budget).toHaveLength(1);
    budget[0]!.flush(BUDGET);
    await rounds({});
    expect(cardText('Budget left')).toContain('Loading…');
    expect(cardText('Budget left')).not.toContain('No plan for this month yet.');

    summary!.flush(SUMMARY);
    await pump(answers);
  });

  it('shows the plan in an empty period, which names no currency of its own', async () => {
    await open(filled({ '/api/records/summary': { ...SUMMARY, count: 0, totals: [] } }));

    expect(cardText('Budget left')).toContain('ZZ-Health');
    expect(cardText('Budget left')).not.toContain('No plan for this month yet.');
  });

  it('says there is no plan in an empty period that has none', async () => {
    await open(
      filled({
        '/api/records/summary': { ...SUMMARY, count: 0, totals: [] },
        '/api/budget': { ...BUDGET, lines: [] },
      }),
    );

    expect(cardText('Budget left')).toContain('No plan for this month yet.');
  });

  it('claims no missing plan when the summary failed, and keeps the other cards', async () => {
    await open(without('/api/records/summary'), ['/api/records/summary']);

    expect(text()).not.toContain('No plan for this month yet.');
    expect(root().querySelector('app-budget-left-card')).toBeNull();
    expect(cardText('Recent transactions')).toContain('ZZ-Household');
  });

  const retryButton = (within: HTMLElement): HTMLButtonElement =>
    within.querySelector<HTMLButtonElement>('app-load-failed button')!;

  it('asks the periods again from the alert when the address names none', async () => {
    await open(without('/api/periods'), ['/api/periods']);

    expect(root().querySelector('app-load-failed')?.textContent).toContain('could not be loaded');
    expect(root().querySelector('app-recent-card')).toBeNull();

    const sent = await retry(root().querySelector('app-load-failed')!);
    expect(sent.map((r) => r.request.url)).toEqual(['/api/periods']);
    sent[0]!.flush(PERIODS);
    await pump(filled());

    expect(cardText('Left to spend')).toContain('27 217.00 UAH');
  });

  it('asks the summary again from its alert and leaves the focus on the page title', async () => {
    await open(without('/api/records/summary'), ['/api/records/summary']);

    retryButton(root()).focus();
    retryButton(root()).click();
    await pump(filled());

    expect(cardText('Left to spend')).toContain('27 217.00 UAH');
    expect(document.activeElement).toBe(root().querySelector('h1'));
  });

  it('keeps the focus on Try again while a card still fails, then gives it to its heading', async () => {
    await open(without('/api/bills'), ['/api/bills']);
    const button = (): HTMLButtonElement => retryButton(card('Next payments'));

    button().focus();
    button().click();
    await pump({}, ['/api/bills']);
    expect(document.activeElement).toBe(button());

    button().click();
    await pump({ '/api/bills': { items: BILLS } });
    expect(document.activeElement).toBe(card('Next payments').querySelector('h2'));
  });

  it('claims no missing account while the sheet balances are on their way', async () => {
    const url = `/api/periods/${START}/balances`;
    const answers = filled({ '/api/storages': { items: [] } });
    const [balances] = await openWaiting(answers, url);

    expect(cardText('My accounts')).not.toContain('No accounts yet.');
    expect(cardText('My accounts')).toContain('Loading…');

    balances!.flush([]);
    await pump(answers);
  });

  it('asks only the failed sheet balances again, not the accounts', async () => {
    const url = `/api/periods/${START}/balances`;
    await open(without(url, { '/api/storages': { items: [] } }), [url]);

    const sent = await retry(card('My accounts').querySelector<HTMLElement>('[role="alert"]')!);

    expect(sent.map((r) => r.request.url)).toEqual([url]);
    sent[0]!.flush([]);
    await pump({});
  });

  it('says in Ukrainian that the page could not be loaded', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open(without('/api/currencies'), ['/api/currencies']);

    expect(alerts()[0]?.textContent).toContain('Не вдалося завантажити.');
    expect(root().querySelector('app-recent-card')).toBeNull();
    expectNoEnglish(root(), ALLOWED);
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open();

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Головна');
    expectNoEnglish(root(), ALLOWED);
  });

  it('shows the plan of another currency when the main one has none', async () => {
    await open(
      filled({
        '/api/budget': {
          ...BUDGET,
          lines: [
            {
              category: 'ZZ-Cafe',
              categoryKind: 'custom',
              currency: 'USD',
              plannedMinor: 10000,
              spentMinor: 2500,
            },
          ],
        },
      }),
    );

    expect(cardText('Budget left')).toContain('25.00 USD of 100.00 USD');
    expect(cardText('Budget left')).not.toContain('No plan for this month yet.');
  });

  it('shows the spending of another currency when the main one has none', async () => {
    const category = aPeriodCategory({
      name: 'ZZ-Cafe',
      totals: [{ currency: 'USD', income: 0, spend: 2500, transfer: 0, carryOver: 0, planned: 0 }],
    });
    await open(filled({ [`/api/periods/${START}/categories`]: [category] }));

    expect(cardText('Spending by category')).toContain('25.00 USD');
    expect(cardText('Spending by category')).not.toContain('Nothing was spent');
  });

  it('names no last period when the one before has a gap', async () => {
    const [older, shown] = HISTORY.items;
    await open(
      filled({ '/api/totals/periods': { items: [{ ...older, end: '2026-12-14' }, shown] } }),
    );

    expect(text()).not.toContain('last period:');
  });

  it('asks for the accounts once, for their card', async () => {
    const storages = await openWaiting(filled(), '/api/storages');

    expect(storages).toHaveLength(1);
    expect(storages[0]!.request.params.get('today')).toBe('2026-12-21');
    storages[0]!.flush(STORAGES);
    await harness.fixture.whenStable();
  });
});
