import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CURRENCIES } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import type { Budget, BudgetLine } from '../../core/api/budget-api';
import { I18n } from '../../core/i18n/i18n';
import { BudgetPage } from './budget-page';

const NOVEMBER: Budget = {
  month: '2026-11',
  period: { start: '2026-11-16', end: '2026-12-15' },
  lines: [
    { category: 'ZZ-Car', currency: 'UAH', plannedMinor: 50000, spentMinor: 15000 },
    { category: 'ZZ-Food', currency: 'UAH', plannedMinor: 10000, spentMinor: 12000 },
    { category: 'ZZ-Refund', currency: 'UAH', plannedMinor: 10000, spentMinor: -500 },
    { category: 'ZZ-Gift', currency: 'UAH', plannedMinor: null, spentMinor: 3000 },
    { category: null, currency: 'UAH', plannedMinor: null, spentMinor: 1000 },
  ],
};

const DECEMBER: Budget = {
  month: '2026-12',
  period: { start: '2026-12-16', end: '2027-01-15' },
  lines: [{ category: 'ZZ-Trip', currency: 'UAH', plannedMinor: 90000, spentMinor: 0 }],
};

const ALLOWED = ['ZZ-Car', 'ZZ-Food', 'ZZ-Refund', 'ZZ-Gift', 'JPY'];

describe('BudgetPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => root().textContent.replace(/\s+/g, ' ');
  const card = (name: string): HTMLElement =>
    [...root().querySelectorAll<HTMLElement>('.budget-card')].find((c) =>
      c.querySelector('h3')?.textContent.includes(name),
    )!;
  const bar = (name: string): string | null | undefined =>
    card(name).querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow');

  async function settle(): Promise<void> {
    await harness.fixture.whenStable();
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  async function answer(url: string, body: unknown): Promise<void> {
    const request = await vi.waitFor(() => {
      TestBed.tick();
      return http.expectOne((req) => req.method === 'GET' && req.urlWithParams === url);
    });
    request.flush(body as object);
  }

  async function open(url = '/budget', budget: Budget = NOVEMBER): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, BudgetPage);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/names', { blocks: ['daily', 'ZZ-Car'], labels: [] });
    if (url === '/budget') await answer('/api/budget?day=2026-12-07', budget);
    await settle();
  }

  async function type(input: HTMLInputElement | null, value: string): Promise<void> {
    input!.value = value;
    input!.dispatchEvent(new Event('input'));
    await settle();
  }

  async function submit(form: Element | null | undefined): Promise<void> {
    form!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  async function savedPlan(body: object, line: BudgetLine): Promise<void> {
    const put = await vi.waitFor(() => http.expectOne('/api/budget/plans'));
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual(body);
    put.flush(line);
    await settle();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'budget', component: BudgetPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  it("opens on the current period's month and shows what is left, over and unplanned", async () => {
    await open();

    expect(root().querySelector('h2')?.textContent).toContain('November 2026');
    expect(text()).toContain('16 Nov - 15 Dec');
    expect(card('ZZ-Car').textContent).toContain('Left 350.00 UAH');
    expect(card('ZZ-Food').textContent).toContain('Over by 20.00 UAH');
    expect(card('ZZ-Gift').textContent).toContain('No plan');
    expect(card('No category').querySelector('form')).toBeNull();
  });

  it('fills each bar with spent over planned, clamped to 0 and 100', async () => {
    await open();

    expect(bar('ZZ-Car')).toBe('30');
    expect(bar('ZZ-Refund')).toBe('0');
    expect(bar('ZZ-Food')).toBe('100');
    expect(card('ZZ-Food').querySelector('.budget-progress-bar')?.classList).toContain('over');
  });

  it('sums the plans and the spending per currency', async () => {
    await open();

    const summary = root().querySelector('.summary')?.textContent.replace(/\s+/g, ' ');
    expect(summary).toContain('Planned 700.00 UAH');
    expect(summary).toContain('Spent 305.00 UAH');
    expect(summary).toContain('Left 395.00 UAH');
  });

  it('saves a plan typed into a card as minor units for the month', async () => {
    await open();
    await type(card('ZZ-Gift').querySelector('input'), '500.00');
    await submit(card('ZZ-Gift').querySelector('form'));

    const planned = { category: 'ZZ-Gift', currency: 'UAH', plannedMinor: 50000, spentMinor: 3000 };
    await savedPlan(
      { month: '2026-11', category: 'ZZ-Gift', currency: 'UAH', amountMinor: 50000 },
      planned,
    );
    await answer('/api/budget?day=2026-12-07', {
      ...NOVEMBER,
      lines: NOVEMBER.lines.map((l) => (l.category === 'ZZ-Gift' ? planned : l)),
    });
    await settle();

    expect(card('ZZ-Gift').textContent).toContain('Left 470.00 UAH');
  });

  it('removes a plan saved empty', async () => {
    await open();
    await type(card('ZZ-Car').querySelector('input'), '');
    await submit(card('ZZ-Car').querySelector('form'));

    await savedPlan(
      { month: '2026-11', category: 'ZZ-Car', currency: 'UAH', amountMinor: 0 },
      { category: 'ZZ-Car', currency: 'UAH', plannedMinor: null, spentMinor: 15000 },
    );
    await answer('/api/budget?day=2026-12-07', NOVEMBER);
  });

  it('refuses an amount that is not money before it is sent', async () => {
    await open();
    await type(card('ZZ-Car').querySelector('input'), '1.234');
    await submit(card('ZZ-Car').querySelector('form'));

    http.expectNone('/api/budget/plans');
    expect(card('ZZ-Car').textContent).toContain('Use at most 2 decimal places.');
  });

  it('plans a new category through the add form', async () => {
    await open();
    const add = [...root().querySelectorAll('button')].find((b) =>
      b.textContent.includes('Add a plan'),
    );
    add?.click();
    await settle();
    await type(root().querySelector('#new-plan-category'), 'ZZ-Trip');
    await type(root().querySelector('#new-plan-amount'), '120');
    expect(root().querySelector<HTMLSelectElement>('#new-plan-currency')?.value).toBe('UAH');
    await submit(root().querySelector('#new-plan-category')?.closest('form'));

    await savedPlan(
      { month: '2026-11', category: 'ZZ-Trip', currency: 'UAH', amountMinor: 12000 },
      { category: 'ZZ-Trip', currency: 'UAH', plannedMinor: 12000, spentMinor: 0 },
    );
    await answer('/api/budget?day=2026-12-07', NOVEMBER);
    await answer('/api/names', { blocks: ['daily', 'ZZ-Car', 'ZZ-Trip'], labels: [] });
    await settle();

    expect(root().querySelector('#new-plan-category')).toBeNull();
  });

  it('asks for the next month', async () => {
    await open();
    root().querySelector<HTMLAnchorElement>('a[aria-label="Next month"]')?.click();

    await answer('/api/budget?month=2026-12', DECEMBER);
    await settle();
    expect(root().querySelector('h2')?.textContent).toContain('December 2026');
    expect(card('ZZ-Trip').textContent).toContain('Left 900.00 UAH');
  });

  it('drops a late answer for the month left behind', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/budget?month=2026-11', BudgetPage);
    const november = await vi.waitFor(() => {
      TestBed.tick();
      return http.expectOne('/api/budget?month=2026-11');
    });
    await harness.navigateByUrl('/budget?month=2026-12', BudgetPage);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/names', { blocks: [], labels: [] });
    await answer('/api/budget?month=2026-12', DECEMBER);
    november.flush(NOVEMBER);
    await settle();

    expect(root().querySelector('h2')?.textContent).toContain('December 2026');
    expect(root().querySelectorAll('.budget-card')).toHaveLength(1);
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open();

    expect(root().querySelector('h2')?.textContent).toContain('Листопад 2026');
    expectNoEnglish(root(), ALLOWED);
  });
});
