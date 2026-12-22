import { provideHttpClient, type HttpParams } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CURRENCIES, aBlock, aPeriod, aRecord, aStorage } from '../../../testing/api-fixtures';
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
  aBlock({
    name,
    totals: [{ currency: 'UAH', income: 0, spend: minor, transfer: 0, carryOver: 0, planned: 0 }],
  });

const BLOCKS = [
  spend('mandatory', 1200000),
  spend('ZZ-Gifts', 181800),
  spend('ZZ-Health', 173600),
  spend('daily', 118300),
  spend('subscriptions', 29800),
  spend('ZZ-Cafe', 24800),
  aBlock({ name: 'income', totals: [] }),
];

const BUDGET: Budget = {
  month: '2026-12',
  period: { start: START, end: '2027-01-15' },
  lines: [
    { category: 'ZZ-Health', currency: 'UAH', plannedMinor: 100000, spentMinor: 173600 },
    { category: 'mandatory', currency: 'UAH', plannedMinor: 1350000, spentMinor: 1200000 },
    { category: 'ZZ-Cafe', currency: 'UAH', plannedMinor: 150000, spentMinor: 24800 },
    { category: 'daily', currency: 'UAH', plannedMinor: 1200000, spentMinor: 118300 },
    { category: 'ZZ-Gifts', currency: 'UAH', plannedMinor: 500000, spentMinor: 1000 },
    { category: 'ZZ-Free', currency: 'UAH', plannedMinor: null, spentMinor: 5000 },
    { category: 'ZZ-Dollar', currency: 'USD', plannedMinor: 1000, spentMinor: 999 },
  ],
};

const bill = (
  id: number,
  label: string,
  day: string,
  minor: number,
  status: Bill['status'],
): Bill => ({
  ...aRecord({
    id,
    label,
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
      label: 'ZZ-Household',
      category: 'daily',
      currency: 'UAH',
      amountMinor: 60000,
      occurredOn: '2026-12-21',
    }),
    aRecord({
      id: 12,
      label: 'ZZ-Salary',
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
    aStorage({ id: 1, name: 'ZZ-Card', balances: [{ currency: 'UAH', amountMinor: 2189550 }] }),
    aStorage({ id: 2, name: 'ZZ-Wallet', balances: [{ currency: 'UAH', amountMinor: 412000 }] }),
    aStorage({ id: 3, name: 'ZZ-Box', balances: [{ currency: 'USD', amountMinor: 150000 }] }),
    aStorage({
      id: 4,
      name: 'ZZ-Old',
      archived: true,
      balances: [{ currency: 'UAH', amountMinor: 999900 }],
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
    [`/api/periods/${START}/blocks`]: BLOCKS,
    [`/api/periods/${START}/balances`]: [],
    '/api/budget': BUDGET,
    '/api/storages': STORAGES,
    '/api/bills': { items: BILLS },
    '/api/records': RECENT,
    '/api/names': { blocks: [], labels: [], icons: [] },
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

  /** Answers every request the page makes, round by round, because a card asks only once the period is known. */
  async function pump(answers: Answers, failing: readonly string[] = []): Promise<void> {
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
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();
  }

  async function open(answers: Answers = filled(), failing: readonly string[] = []): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/', HomePage);
    await pump(answers, failing);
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
        [`/api/periods/${START}/blocks`]: [],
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
          { kind: 'on_hand', label: 'ZZ-cash', amountMinor: 100000, currency: 'UAH' },
        ],
      }),
    );

    expect(cardText('My accounts')).toContain('Add your first account');
    expect(cardText('My accounts')).toContain('ZZ-cash');
    expect(cardText('My accounts')).toContain('1 000.00 UAH');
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
        [`/api/periods/${START}/blocks`]: [],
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

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open();

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Головна');
    expectNoEnglish(root(), ALLOWED);
  });
});
