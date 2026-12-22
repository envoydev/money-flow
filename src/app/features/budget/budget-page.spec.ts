import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatMenuHarness } from '@angular/material/menu/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CURRENCIES, aPeriod } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import type { Budget, BudgetLine } from '../../core/api/budget-api';
import { I18n } from '../../core/i18n/i18n';
import { CATEGORY_ICONS } from '../../core/icon/icons';
import { RecordsChanged } from '../../core/records-changed';
import { BudgetPage } from './budget-page';

const NOVEMBER: Budget = {
  month: '2026-11',
  period: { start: '2026-11-16', end: '2026-12-15' },
  lines: [
    { category: 'ZZ-Car', currency: 'UAH', plannedMinor: 50000, spentMinor: 15000 },
    { category: 'ZZ-Food', currency: 'UAH', plannedMinor: 100000, spentMinor: 173600 },
    { category: 'ZZ-Refund', currency: 'UAH', plannedMinor: 10000, spentMinor: -500 },
    { category: 'ZZ-Gift', currency: 'UAH', plannedMinor: null, spentMinor: 3000 },
    { category: null, currency: 'UAH', plannedMinor: null, spentMinor: 1000 },
  ],
};

const EMPTY: Budget = { ...NOVEMBER, lines: [] };

const BUDGET_URL = '/api/budget?day=2026-11-16';
const ALLOWED = ['ZZ-Car', 'ZZ-Food', 'ZZ-Refund', 'ZZ-Gift', 'JPY', 'UAH'];

describe('BudgetPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => root().textContent.replace(/\s+/g, ' ');
  const row = (name: string): HTMLElement =>
    [...root().querySelectorAll<HTMLElement>('.row')].find((r) =>
      r.querySelector('.name')?.textContent.includes(name),
    )!;
  const press = (name: string): HTMLButtonElement =>
    row(name).querySelector<HTMLButtonElement>('button.row-button')!;
  const bar = (name: string): string | null | undefined =>
    row(name).querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow');

  async function settle(): Promise<void> {
    await harness.fixture.whenStable();
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  async function answer(url: string, body: unknown): Promise<void> {
    const requests = await vi.waitFor(() => {
      TestBed.tick();
      const found = http.match((req) => req.method === 'GET' && req.urlWithParams === url);
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    for (const request of requests) request.flush(body as object);
  }

  async function open(
    budget: Budget = NOVEMBER,
    icons: { name: string; icon: string }[] = [],
  ): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/budget', BudgetPage);
    await answer('/api/periods?today=2026-12-07', {
      periods: [aPeriod()],
      current: { start: '2026-11-16', end: '2026-12-15' },
    });
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/names', { blocks: ['daily', 'ZZ-Car'], labels: [], icons });
    await answer(BUDGET_URL, budget);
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

  async function copied(body: { copied: number; from: string | null; budget: Budget }) {
    const post = await vi.waitFor(() => http.expectOne('/api/budget/plans/copy'));
    expect(post.request.method).toBe('POST');
    expect(post.request.body).toEqual({ month: '2026-11' });
    post.flush(body);
    await vi.waitFor(() => {
      TestBed.tick();
      harness.fixture.detectChanges();
      expect(
        root().querySelector('[role="status"], #new-plan-category, [role="alert"]'),
      ).not.toBeNull();
    });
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

  it("shows the period's dates and what is left, over and unplanned", async () => {
    await open();

    expect(root().querySelector('h1')?.textContent).toContain('Budget');
    expect(text()).toContain('16 Nov - 15 Dec');
    expect(row('ZZ-Car').textContent).toContain('Left 350.00 UAH');
    expect(row('ZZ-Food').textContent).toContain('Over by 736.00 UAH');
    expect(row('ZZ-Food').querySelector('app-icon.over-icon')).not.toBeNull();
  });

  it('keeps a line with spending and no plan under No plan yet', async () => {
    await open();

    const unplanned = root().querySelector('.unplanned');
    expect(unplanned?.textContent).toContain('No plan yet');
    expect(unplanned?.textContent).toContain('ZZ-Gift');
    expect(unplanned?.textContent).toContain('No category');
    expect(root().querySelector('.planned')?.textContent).not.toContain('ZZ-Gift');
  });

  it('fills each bar with spent over planned, clamped to 0 and 100', async () => {
    await open();

    expect(bar('ZZ-Car')).toBe('30');
    expect(bar('ZZ-Refund')).toBe('0');
    expect(bar('ZZ-Food')).toBe('100');
    expect(row('ZZ-Food').querySelector('.track')?.classList).toContain('over');
  });

  it('sums the plans and the spending per currency', async () => {
    await open();

    const summary = root().querySelector('.summary')?.textContent.replace(/\s+/g, ' ');
    expect(summary).toContain('Planned 1 600.00 UAH');
    expect(summary).toContain('Spent 1 921.00 UAH');
    expect(summary).toContain('Over by 321.00 UAH');
  });

  it('shows no editor until a row is pressed, then one editor at a time', async () => {
    await open();
    expect(root().querySelectorAll('.row form')).toHaveLength(0);

    press('ZZ-Car').click();
    await settle();
    expect(root().querySelectorAll('.row form')).toHaveLength(1);
    expect(row('ZZ-Car').querySelector('form')).not.toBeNull();

    press('ZZ-Food').click();
    await settle();
    expect(root().querySelectorAll('.row form')).toHaveLength(1);
    expect(row('ZZ-Food').querySelector('form')).not.toBeNull();
  });

  it('saves the plan of a pressed row as minor units for the month, then loads the page again', async () => {
    await open();
    press('ZZ-Gift').click();
    await settle();
    await type(row('ZZ-Gift').querySelector('input'), '500.00');
    await submit(row('ZZ-Gift').querySelector('form'));

    const planned = { category: 'ZZ-Gift', currency: 'UAH', plannedMinor: 50000, spentMinor: 3000 };
    await savedPlan(
      { month: '2026-11', category: 'ZZ-Gift', currency: 'UAH', amountMinor: 50000 },
      planned,
    );
    await answer(BUDGET_URL, {
      ...NOVEMBER,
      lines: NOVEMBER.lines.map((l) => (l.category === 'ZZ-Gift' ? planned : l)),
    });
    await settle();

    expect(row('ZZ-Gift').textContent).toContain('Left 470.00 UAH');
    expect(root().querySelectorAll('.row form')).toHaveLength(0);
    expect(document.activeElement).toBe(press('ZZ-Gift'));
  });

  it('leaves the focus in a row opened while the saved plan loads', async () => {
    await open();
    press('ZZ-Gift').click();
    await settle();
    await type(row('ZZ-Gift').querySelector('input'), '500.00');
    await submit(row('ZZ-Gift').querySelector('form'));
    await savedPlan(
      { month: '2026-11', category: 'ZZ-Gift', currency: 'UAH', amountMinor: 50000 },
      { category: 'ZZ-Gift', currency: 'UAH', plannedMinor: 50000, spentMinor: 3000 },
    );
    // The reload is still open, so waiting for a stable page would never end.
    TestBed.tick();
    press('ZZ-Car').click();
    TestBed.tick();
    harness.fixture.detectChanges();
    const field = row('ZZ-Car').querySelector('input');
    field?.focus();

    await answer(BUDGET_URL, NOVEMBER);
    await settle();

    expect(document.activeElement).toBe(field);
  });

  it('sends one copy when the button is pressed twice', async () => {
    await open(EMPTY);
    const button = root().querySelector<HTMLButtonElement>('app-empty-state button');
    button?.click();
    button?.click();
    await settle();

    await copied({ copied: 2, from: '2026-10', budget: NOVEMBER });
  });

  it('shows the icon a user picked for a category', async () => {
    await open(NOVEMBER, [{ name: 'ZZ-Car', icon: 'car' }]);

    expect(row('ZZ-Car').querySelector('.icon-circle path')?.getAttribute('d')).toBe(
      CATEGORY_ICONS['car']?.icon[4],
    );
  });

  it('removes a plan saved with amount 0', async () => {
    await open();
    press('ZZ-Car').click();
    await settle();
    await type(row('ZZ-Car').querySelector('input'), '0');
    await submit(row('ZZ-Car').querySelector('form'));

    await savedPlan(
      { month: '2026-11', category: 'ZZ-Car', currency: 'UAH', amountMinor: 0 },
      { category: 'ZZ-Car', currency: 'UAH', plannedMinor: null, spentMinor: 15000 },
    );
    await answer(BUDGET_URL, NOVEMBER);
  });

  it('refuses an amount that is not money before it is sent', async () => {
    await open();
    press('ZZ-Car').click();
    await settle();
    await type(row('ZZ-Car').querySelector('input'), '1.234');
    await submit(row('ZZ-Car').querySelector('form'));

    http.expectNone('/api/budget/plans');
    expect(row('ZZ-Car').textContent).toContain('Use at most 2 decimal places.');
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
    await submit(root().querySelector('#new-plan-category')?.closest('form'));

    await savedPlan(
      { month: '2026-11', category: 'ZZ-Trip', currency: 'UAH', amountMinor: 12000 },
      { category: 'ZZ-Trip', currency: 'UAH', plannedMinor: 12000, spentMinor: 0 },
    );
    await answer(BUDGET_URL, NOVEMBER);
    await answer('/api/names', { blocks: ['daily', 'ZZ-Car', 'ZZ-Trip'], labels: [] });
    await settle();

    expect(root().querySelector('#new-plan-category')).toBeNull();
  });

  it('plans a known category picked by its page name', async () => {
    await open();
    [...root().querySelectorAll('button')]
      .find((b) => b.textContent.includes('Add a plan'))
      ?.click();
    await settle();
    await type(root().querySelector('#new-plan-category'), 'Everyday');
    await type(root().querySelector('#new-plan-amount'), '120');
    await submit(root().querySelector('#new-plan-category')?.closest('form'));

    const put = await vi.waitFor(() => http.expectOne('/api/budget/plans'));
    expect(put.request.body).toMatchObject({ category: 'daily' });
    put.flush(null, { status: 500, statusText: 'Error' });
    await settle();
  });

  it('explains an empty month with one button that copies the plans and says how many', async () => {
    await open(EMPTY);
    const buttons = root().querySelectorAll('app-empty-state button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent).toContain('Copy plans from last month');

    (buttons[0] as HTMLButtonElement).click();
    await settle();
    await copied({ copied: 2, from: '2026-10', budget: NOVEMBER });

    expect(root().querySelector('[role="status"]')?.textContent).toContain('Copied 2 plans');
    expect(row('ZZ-Car')).toBeTruthy();
  });

  it('opens the plan form from an empty month when no earlier month has plans', async () => {
    await open(EMPTY);
    root().querySelector<HTMLButtonElement>('app-empty-state button')?.click();
    await settle();
    await copied({ copied: 0, from: null, budget: EMPTY });

    expect(root().querySelector('#new-plan-category')).not.toBeNull();
  });

  it('copies the plans from the page menu when the month already has plans', async () => {
    await open();
    expect(root().querySelector('app-empty-state')).toBeNull();
    const menu = await TestbedHarnessEnvironment.documentRootLoader(harness.fixture).getHarness(
      MatMenuHarness,
    );
    await menu.open();
    await menu.clickItem({ text: /Copy plans from last month/ });
    await settle();
    await copied({ copied: 1, from: '2026-10', budget: NOVEMBER });

    expect(root().querySelector('[role="status"]')?.textContent).toContain('Copied 1 plan');
  });

  it('loads the numbers again after a record is saved elsewhere', async () => {
    await open();
    TestBed.inject(RecordsChanged).notify();
    TestBed.tick();

    await answer(BUDGET_URL, {
      ...NOVEMBER,
      lines: [{ category: 'ZZ-Car', currency: 'UAH', plannedMinor: 50000, spentMinor: 20000 }],
    });
    await settle();

    expect(row('ZZ-Car').textContent).toContain('Left 300.00 UAH');
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open();
    press('ZZ-Car').click();
    await settle();

    expect(text()).toContain('Перевищено на');
    expectNoEnglish(root(), ALLOWED);
  });
});
