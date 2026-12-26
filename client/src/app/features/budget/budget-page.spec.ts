import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatMenuHarness } from '@angular/material/menu/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CURRENCIES, aCategory, aPeriod } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { problemText } from '../../core/api/api-error';
import type { Budget, BudgetLine } from '../../core/api/budget-api';
import { I18n } from '../../core/i18n/i18n';
import { CATEGORY_ICONS } from '../../core/icon/icons';
import { RecordsChanged } from '../../core/records-changed';
import { BudgetPage } from './budget-page';

const NOVEMBER: Budget = {
  month: '2026-11',
  period: { start: '2026-11-16', end: '2026-12-15' },
  lines: [
    {
      category: 'ZZ-Car',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: 50000,
      spentMinor: 15000,
    },
    {
      category: 'ZZ-Food',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: 100000,
      spentMinor: 173600,
    },
    {
      category: 'ZZ-Refund',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: 10000,
      spentMinor: -500,
    },
    {
      category: 'ZZ-Gift',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: null,
      spentMinor: 3000,
    },
    { category: null, categoryKind: null, currency: 'UAH', plannedMinor: null, spentMinor: 1000 },
  ],
};

const EMPTY: Budget = { ...NOVEMBER, lines: [] };

const BUDGET_URL = '/api/budget?day=2026-11-16';
const PERIODS = {
  periods: [aPeriod()],
  current: { start: '2026-11-16', end: '2026-12-15' },
};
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
    categories = [aCategory('daily', 'sheet'), aCategory('ZZ-Car')],
  ): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/budget', BudgetPage);
    await answer('/api/periods?today=2026-12-07', {
      periods: [aPeriod()],
      current: { start: '2026-11-16', end: '2026-12-15' },
    });
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/names', {
      categories,
      labels: [],
    });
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
        root().querySelector('[role="status"]:not(:empty), #new-plan-category, [role="alert"]'),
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

    const planned: BudgetLine = {
      category: 'ZZ-Gift',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: 50000,
      spentMinor: 3000,
    };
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
      {
        category: 'ZZ-Gift',
        categoryKind: 'custom',
        currency: 'UAH',
        plannedMinor: 50000,
        spentMinor: 3000,
      },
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
    await open(NOVEMBER, [aCategory('ZZ-Car', 'custom', 'car')]);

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
      {
        category: 'ZZ-Car',
        categoryKind: 'custom',
        currency: 'UAH',
        plannedMinor: null,
        spentMinor: 15000,
      },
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
      {
        category: 'ZZ-Trip',
        categoryKind: 'custom',
        currency: 'UAH',
        plannedMinor: 12000,
        spentMinor: 0,
      },
    );
    await answer(BUDGET_URL, NOVEMBER);
    await answer('/api/names', {
      categories: [aCategory('daily', 'sheet'), aCategory('ZZ-Car'), aCategory('ZZ-Trip')],
      labels: [],
    });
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

  it('moves the keyboard to the title when Copy plans leaves with the empty month', async () => {
    await open(EMPTY);
    const copy = root().querySelector<HTMLButtonElement>('app-empty-state button')!;
    copy.focus();
    copy.click();
    await settle();
    await copied({ copied: 2, from: '2026-10', budget: NOVEMBER });

    expect(copy.isConnected).toBe(false);
    expect(document.activeElement).toBe(root().querySelector('h1'));
  });

  it('has the empty status in the page before a copy, and puts the notice into it', async () => {
    await open(EMPTY);
    const status = root().querySelector('[role="status"]');
    expect(status?.textContent).toBe('');

    root().querySelector<HTMLButtonElement>('app-empty-state button')?.click();
    await settle();
    await copied({ copied: 2, from: '2026-10', budget: NOVEMBER });

    expect(status?.textContent).toContain('Copied 2 plans');
  });

  it('says the month has every plan already, and shows the budget of the answer', async () => {
    await open(EMPTY);
    root().querySelector<HTMLButtonElement>('app-empty-state button')?.click();
    await settle();
    await copied({ copied: 0, from: '2026-10', budget: NOVEMBER });

    expect(root().querySelector('[role="status"]')?.textContent).toContain(
      'This month already has all the plans to copy.',
    );
    expect(row('ZZ-Car')).toBeTruthy();
    expect(root().querySelector('#new-plan-category')).toBeNull();
  });

  it('says in Ukrainian that the month has every plan already', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open(EMPTY);
    root().querySelector<HTMLButtonElement>('app-empty-state button')?.click();
    await settle();
    await copied({ copied: 0, from: '2026-10', budget: NOVEMBER });

    expect(text()).toContain('У цьому місяці вже є всі плани для копіювання.');
    expectNoEnglish(root(), ALLOWED);
  });

  it('reads the budget again when the copy answered during a reload', async () => {
    await open(EMPTY);
    TestBed.inject(RecordsChanged).notify();
    await answer('/api/periods?today=2026-12-07', PERIODS);
    TestBed.tick();
    http.expectOne(BUDGET_URL); // left unanswered: the write below stops it
    await answer('/api/names', { categories: [aCategory('daily', 'sheet')], labels: [] });
    root().querySelector<HTMLButtonElement>('app-empty-state button')?.click();
    const post = await vi.waitFor(() => http.expectOne('/api/budget/plans/copy'));

    post.flush({ copied: 2, from: '2026-10', budget: NOVEMBER });
    await answer(BUDGET_URL, NOVEMBER);
    await settle();
  });

  it('reads the category names again after a record is saved elsewhere', async () => {
    await open();
    TestBed.inject(RecordsChanged).notify();
    await answer('/api/periods?today=2026-12-07', PERIODS);
    TestBed.tick();

    await answer('/api/names', { categories: [aCategory('daily', 'sheet')], labels: [] });
    await answer(BUDGET_URL, NOVEMBER);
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
    await answer('/api/periods?today=2026-12-07', PERIODS);
    TestBed.tick();

    await answer('/api/names', {
      categories: [aCategory('daily', 'sheet'), aCategory('ZZ-Car')],
      labels: [],
    });
    await answer(BUDGET_URL, {
      ...NOVEMBER,
      lines: [
        {
          category: 'ZZ-Car',
          categoryKind: 'custom',
          currency: 'UAH',
          plannedMinor: 50000,
          spentMinor: 20000,
        },
      ],
    });
    await settle();

    expect(row('ZZ-Car').textContent).toContain('Left 300.00 UAH');
  });

  const cancelButton = (form: Element | null): HTMLButtonElement =>
    form!.querySelector<HTMLButtonElement>('button[type="button"]')!;

  async function toOctober(): Promise<void> {
    await harness.navigateByUrl('/budget?period=2026-10-16');
    await answer('/api/budget?day=2026-10-16', { ...NOVEMBER, month: '2026-10' });
    await settle();
  }

  it('shows the saved plan, not the typed text, when a cancelled editor opens again', async () => {
    await open();
    press('ZZ-Car').click();
    await settle();
    await type(row('ZZ-Car').querySelector('input'), '999');
    cancelButton(row('ZZ-Car').querySelector('form')).click();
    await settle();
    press('ZZ-Car').click();
    await settle();

    expect(row('ZZ-Car').querySelector('input')?.value).toBe('500.00');
  });

  it('keeps the plan editor open while its save runs', async () => {
    await open();
    press('ZZ-Car').click();
    await settle();
    row('ZZ-Car')
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    const put = await vi.waitFor(() => http.expectOne('/api/budget/plans'));
    TestBed.tick();
    harness.fixture.detectChanges();

    expect(cancelButton(row('ZZ-Car').querySelector('form')).disabled).toBe(true);
    expect(press('ZZ-Car').disabled).toBe(true);
    expect(press('ZZ-Food').disabled).toBe(true);

    put.flush(null, { status: 500, statusText: 'Error' });
    await vi.waitFor(() => {
      harness.fixture.detectChanges();
      expect(cancelButton(row('ZZ-Car').querySelector('form')).disabled).toBe(false);
    });
    expect(press('ZZ-Food').disabled).toBe(false);
  });

  it('keeps the new plan form open while its save runs', async () => {
    await open();
    [...root().querySelectorAll('button')]
      .find((b) => b.textContent.includes('Add a plan'))
      ?.click();
    await settle();
    await type(root().querySelector('#new-plan-category'), 'ZZ-Trip');
    await type(root().querySelector('#new-plan-amount'), '120');
    const form = root().querySelector('#new-plan-category')!.closest('form')!;
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    const put = await vi.waitFor(() => http.expectOne('/api/budget/plans'));
    TestBed.tick();
    harness.fixture.detectChanges();

    expect(cancelButton(form).disabled).toBe(true);
    put.flush(null, { status: 500, statusText: 'Error' });
    await vi.waitFor(() => {
      harness.fixture.detectChanges();
      expect(cancelButton(form).disabled).toBe(false);
    });
  });

  it('drops the copied notice and the open editor when the period changes', async () => {
    await open(EMPTY);
    root().querySelector<HTMLButtonElement>('app-empty-state button')?.click();
    await settle();
    await copied({ copied: 2, from: '2026-10', budget: NOVEMBER });
    press('ZZ-Car').click();
    await settle();

    await toOctober();

    expect(root().querySelector('[role="status"]')?.textContent).toBe('');
    expect(root().querySelector('.row form')).toBeNull();
  });

  it('closes the new plan form when the period changes, for its text was meant for the old one', async () => {
    await open(NOVEMBER);
    root().querySelector<HTMLButtonElement>('.add-plan')?.click();
    await settle();
    expect(root().querySelector('app-plan-form')).not.toBeNull();

    await toOctober();

    expect(root().querySelector('app-plan-form')).toBeNull();
  });

  it('drops the copy error when the period changes', async () => {
    await open(EMPTY);
    root().querySelector<HTMLButtonElement>('app-empty-state button')?.click();
    const post = await vi.waitFor(() => http.expectOne('/api/budget/plans/copy'));
    post.flush(null, { status: 500, statusText: 'Error' });
    await settle();
    expect(root().querySelector('[role="alert"]')).not.toBeNull();

    await toOctober();

    expect(root().querySelector('[role="alert"]')).toBeNull();
  });

  it('offers a new read of the periods when it failed, not Loading for ever', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/budget', BudgetPage);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/names', { categories: [], labels: [] });
    http
      .expectOne('/api/periods?today=2026-12-07')
      .flush(null, { status: 500, statusText: 'Error' });
    await settle();

    expect(text()).not.toContain('Loading');
    root().querySelector<HTMLButtonElement>('app-load-failed button')!.click();
    await answer('/api/periods?today=2026-12-07', {
      periods: [aPeriod()],
      current: { start: '2026-11-16', end: '2026-12-15' },
    });
    await answer(BUDGET_URL, NOVEMBER);
    await settle();
    expect(row('ZZ-Car')).toBeTruthy();
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open();
    press('ZZ-Car').click();
    await settle();

    expect(text()).toContain('Перевищено на');
    expectNoEnglish(root(), ALLOWED);
  });

  const NAMES = { categories: [aCategory('daily', 'sheet'), aCategory('ZZ-Car')], labels: [] };
  const addButton = (): HTMLButtonElement => root().querySelector('.add-plan')!;
  const failure = { status: 500, statusText: 'Server Error' };

  // Unlike settle(), it does not wait for a request that is still open.
  function render(): void {
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  async function fail(url: string): Promise<void> {
    const request = await vi.waitFor(() => {
      TestBed.tick();
      return http.expectOne((req) => req.urlWithParams === url);
    });
    request.flush(null, failure);
  }

  async function openFailing(
    failing: '/api/names' | '/api/currencies' | typeof BUDGET_URL,
    budget: Budget = NOVEMBER,
  ): Promise<void> {
    const bodies = {
      '/api/periods?today=2026-12-07': {
        periods: [aPeriod()],
        current: { start: '2026-11-16', end: '2026-12-15' },
      },
      '/api/currencies': { items: CURRENCIES },
      '/api/names': NAMES,
      [BUDGET_URL]: budget,
    };
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/budget', BudgetPage);
    for (const [url, body] of Object.entries(bodies)) {
      await (url === failing ? fail(url) : answer(url, body));
    }
    await settle();
  }

  async function planEveryday(): Promise<void> {
    await type(root().querySelector('#new-plan-category'), 'Everyday');
    await type(root().querySelector('#new-plan-amount'), '120');
    await submit(root().querySelector('#new-plan-category')?.closest('form'));

    const put = http.expectOne('/api/budget/plans');
    expect(put.request.body).toMatchObject({ category: 'daily' });
    put.flush(null, failure);
    await settle();
  }

  it('holds Add a plan back until a failed category list is read again', async () => {
    await openFailing('/api/names');
    expect(text()).toContain('The categories could not be loaded.');
    expect(row('ZZ-Car')).toBeTruthy();
    expect(addButton().getAttribute('aria-disabled')).toBe('true');
    addButton().click();
    await settle();
    expect(root().querySelector('app-plan-form')).toBeNull();

    root().querySelector<HTMLButtonElement>('app-load-failed button')!.click();
    render();
    const requests = http.match(() => true);
    expect(requests.map((req) => req.request.url)).toEqual(['/api/names']);
    requests[0]!.flush(NAMES);
    await settle();
    addButton().click();
    await settle();
    await planEveryday();
  });

  it('says nothing to copy, and opens no plan form, while the category list is failed', async () => {
    await openFailing('/api/names', EMPTY);
    root().querySelector<HTMLButtonElement>('app-empty-state button')!.click();
    render();
    http.expectOne('/api/budget/plans/copy').flush({ copied: 0, from: null, budget: EMPTY });

    await vi.waitFor(() => {
      render();
      expect(text()).toContain('No earlier month has plans to copy.');
    });
    expect(root().querySelector('app-plan-form')).toBeNull();
  });

  it('shows no amount without the currencies and reads only them again', async () => {
    await openFailing('/api/currencies');
    expect(root().querySelector('.row')).toBeNull();
    expect(root().querySelector('app-budget-card')).toBeNull();
    expect(text()).toContain('The budget could not be loaded.');
    expect(addButton().getAttribute('aria-disabled')).toBe('true');

    root().querySelector<HTMLButtonElement>('app-load-failed button')!.click();
    render();
    expect(http.match(() => true).map((req) => req.request.url)).toEqual(['/api/currencies']);
  });

  it('keeps the open plan form and its text when a reload of the budget fails', async () => {
    await open();
    addButton().click();
    await settle();
    await type(root().querySelector('#new-plan-category'), 'ZZ-Trip');
    TestBed.inject(RecordsChanged).notify();
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer('/api/names', {
      categories: [aCategory('daily', 'sheet'), aCategory('ZZ-Car')],
      labels: [],
    });
    await fail(BUDGET_URL);
    await settle();

    expect(root().querySelector('app-load-failed')).not.toBeNull();
    expect(root().querySelector<HTMLInputElement>('#new-plan-category')?.value).toBe('ZZ-Trip');
  });

  it('puts the focus back on Add a plan after Cancel', async () => {
    await open();
    addButton().click();
    await settle();
    [...root().querySelectorAll<HTMLButtonElement>('app-plan-form button')]
      .find((b) => b.textContent.includes('Cancel'))!
      .click();
    await settle();

    expect(document.activeElement).toBe(addButton());
  });

  it('puts the focus back on Add a plan after a plan is saved', async () => {
    await open();
    addButton().click();
    await settle();
    await type(root().querySelector('#new-plan-category'), 'ZZ-Trip');
    await type(root().querySelector('#new-plan-amount'), '120');
    await submit(root().querySelector('#new-plan-category')?.closest('form'));
    await savedPlan(
      { month: '2026-11', category: 'ZZ-Trip', currency: 'UAH', amountMinor: 12000 },
      {
        category: 'ZZ-Trip',
        categoryKind: 'custom',
        currency: 'UAH',
        plannedMinor: 12000,
        spentMinor: 0,
      },
    );
    await answer(BUDGET_URL, NOVEMBER);
    await answer('/api/names', NAMES);
    await settle();

    expect(document.activeElement).toBe(addButton());
  });

  it('saves an open plan form to its own month after a reload of the budget fails', async () => {
    await open();
    addButton().click();
    await settle();
    TestBed.inject(RecordsChanged).notify();
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer('/api/names', {
      categories: [aCategory('daily', 'sheet'), aCategory('ZZ-Car')],
      labels: [],
    });
    await fail(BUDGET_URL);
    await settle();
    await type(root().querySelector('#new-plan-category'), 'ZZ-Trip');
    await type(root().querySelector('#new-plan-amount'), '120');
    await submit(root().querySelector('#new-plan-category')?.closest('form'));

    const put = http.expectOne('/api/budget/plans');
    expect(put.request.body).toMatchObject({ month: '2026-11' });
    put.flush(null, failure);
    await settle();
  });

  it('holds Add a plan back until the month of the budget is known', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/budget', BudgetPage);
    await answer('/api/periods?today=2026-12-07', {
      periods: [aPeriod()],
      current: { start: '2026-11-16', end: '2026-12-15' },
    });
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/names', NAMES);
    const budget = await vi.waitFor(() => {
      render();
      return http.expectOne(BUDGET_URL);
    });
    render();

    expect(addButton().getAttribute('aria-disabled')).toBe('true');
    budget.flush(NOVEMBER);
    await settle();
    expect(addButton().getAttribute('aria-disabled')).not.toBe('true');
  });

  it('keeps the stored names in an open plan form when a reload of them fails', async () => {
    await open();
    addButton().click();
    await settle();
    await type(root().querySelector('#new-plan-category'), 'ZZ-Trip');
    await type(root().querySelector('#new-plan-amount'), '120');
    root()
      .querySelector('#new-plan-category')!
      .closest('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    render();
    http.expectOne('/api/budget/plans').flush({
      category: 'ZZ-Trip',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: 12000,
      spentMinor: 0,
    });
    const names = await vi.waitFor(() => {
      render();
      expect(root().querySelector('app-plan-form')).toBeNull();
      return http.expectOne('/api/names');
    });
    http.expectOne(BUDGET_URL).flush(NOVEMBER);
    addButton().click();
    render();
    names.flush(null, failure);
    await settle();

    await planEveryday();
  });

  it('says in Ukrainian that the categories could not be read', async () => {
    TestBed.inject(I18n).setLang('uk');
    await openFailing('/api/names');
    expect(root().querySelector('app-load-failed')).not.toBeNull();
    expectNoEnglish(root(), ALLOWED);
  });

  it('says in Ukrainian that the budget could not be read', async () => {
    TestBed.inject(I18n).setLang('uk');
    await openFailing(BUDGET_URL);
    expect(root().querySelector('app-load-failed')).not.toBeNull();
    expectNoEnglish(root(), ALLOWED);
  });

  async function pump(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  async function plan(name: string, value: string): Promise<TestRequest> {
    press(name).click();
    await pump();
    const input = row(name).querySelector('input')!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    row(name)
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await pump();
    return http.expectOne('/api/budget/plans');
  }

  const LINE: BudgetLine = {
    category: 'ZZ-Car',
    categoryKind: 'custom',
    currency: 'UAH',
    plannedMinor: 60000,
    spentMinor: 0,
  };

  it('reads the budget again for a plan saved while it loads', async () => {
    await open();
    (await plan('ZZ-Car', '600')).flush(LINE);
    await pump();
    const first = http.expectOne(BUDGET_URL);

    (await plan('ZZ-Food', '700')).flush(LINE);
    await pump();
    first.flush(NOVEMBER);

    await answer(BUDGET_URL, NOVEMBER);
  });

  const lost = (): ProgressEvent => new ProgressEvent('error');

  it('reads the budget again when the answer to a row plan is lost', async () => {
    await open();
    (await plan('ZZ-Car', '600')).error(lost());

    await answer(BUDGET_URL, NOVEMBER);
    await settle();
    expect(row('ZZ-Car').textContent).toContain(problemText('network'));
  });

  const alertTexts = (): string =>
    [...root().querySelectorAll('[role="alert"]')].map((alert) => alert.textContent).join(' ');

  it('keeps the row, the typed amount and the error when the budget read after a lost save fails', async () => {
    await open();
    (await plan('ZZ-Car', '600')).error(lost());

    await fail(BUDGET_URL);
    await settle();

    expect(root().querySelector('app-load-failed')).not.toBeNull();
    expect(root().querySelector('[data-row="ZZ-Car UAH"] input')).not.toBeNull();
    expect(row('ZZ-Car').querySelector('input')?.value).toBe('600');
    expect(alertTexts()).toContain(problemText('network'));
  });

  it('keeps the budget and the open new plan when both reads after a lost save fail', async () => {
    await open();
    [...root().querySelectorAll('button')]
      .find((b) => b.textContent.includes('Add a plan'))
      ?.click();
    await settle();
    await type(root().querySelector('#new-plan-category'), 'ZZ-Trip');
    await type(root().querySelector('#new-plan-amount'), '120');
    await submit(root().querySelector('#new-plan-category')?.closest('form'));
    (await vi.waitFor(() => http.expectOne('/api/budget/plans'))).error(lost());

    await fail(BUDGET_URL);
    await fail('/api/names');
    await settle();

    expect(root().querySelectorAll('app-budget-card').length).toBeGreaterThan(0);
    expect(root().querySelector<HTMLInputElement>('#new-plan-amount')?.value).toBe('120');
    expect(alertTexts()).toContain(problemText('network'));

    root()
      .querySelector<HTMLFormElement>('app-plan-form form')!
      .querySelector<HTMLButtonElement>('button[type="button"]')
      ?.click();
    await settle();
    const add = root().querySelector('.add-plan');
    expect(add).not.toBeNull();
    expect(add?.getAttribute('aria-disabled')).not.toBe('true');
  });

  it('keeps the budget when the periods cannot be read again', async () => {
    await open();
    TestBed.inject(RecordsChanged).notify();

    await fail('/api/periods?today=2026-12-07');
    await answer(BUDGET_URL, NOVEMBER);
    await answer('/api/names', {
      categories: [aCategory('daily', 'sheet'), aCategory('ZZ-Car')],
      labels: [],
    });
    await settle();

    expect(root().querySelectorAll('app-budget-card').length).toBeGreaterThan(0);
  });

  it('reads the budget and the names again when the answer to a new plan is lost', async () => {
    await open();
    [...root().querySelectorAll('button')]
      .find((b) => b.textContent.includes('Add a plan'))
      ?.click();
    await settle();
    await type(root().querySelector('#new-plan-category'), 'ZZ-Trip');
    await type(root().querySelector('#new-plan-amount'), '120');
    await submit(root().querySelector('#new-plan-category')?.closest('form'));
    (await vi.waitFor(() => http.expectOne('/api/budget/plans'))).error(lost());

    await answer(BUDGET_URL, NOVEMBER);
    await answer('/api/names', {
      categories: [aCategory('daily', 'sheet'), aCategory('ZZ-Trip')],
      labels: [],
    });
  });

  it('reads the budget again when the answer to a copy is lost', async () => {
    await open(EMPTY);
    [...root().querySelectorAll('button')].find((b) => b.textContent.includes('Copy'))?.click();
    (await vi.waitFor(() => http.expectOne('/api/budget/plans/copy'))).error(lost());

    await answer(BUDGET_URL, NOVEMBER);
  });

  it('plans by the Ukrainian name in the Ukrainian view', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open(NOVEMBER, [
      aCategory('ZZ-Car', 'custom', null, 'ЗЗ-авто'),
      aCategory('ZZ-Trip', 'custom', null, 'ЗЗ-подорож'),
      aCategory('ZZ-Bus', 'custom', null, 'ЗЗ'),
      aCategory('ZZ-Bike', 'custom', null, 'ЗЗ'),
    ]);
    expect(root().textContent).toContain('ЗЗ-авто');
    expect(root().textContent).not.toContain('ZZ-Car');

    [...root().querySelectorAll('button')]
      .find((b) => b.textContent.includes('Додати план'))
      ?.click();
    await settle();
    await type(root().querySelector('#new-plan-category'), 'ЗЗ');
    await type(root().querySelector('#new-plan-amount'), '120');
    await submit(root().querySelector('#new-plan-category')?.closest('form'));
    http.expectNone('/api/budget/plans');
    expect(root().textContent).toContain('Цю назву мають кілька категорій');

    await type(root().querySelector('#new-plan-category'), 'ЗЗ-подорож');
    await submit(root().querySelector('#new-plan-category')?.closest('form'));

    const put = await vi.waitFor(() => http.expectOne('/api/budget/plans'));
    expect(put.request.body).toMatchObject({ category: 'ZZ-Trip' });
    put.flush(null, { status: 500, statusText: 'Error' });
    await settle();
  });
});
