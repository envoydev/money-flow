import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CURRENCIES, aPeriod } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { AddOpener } from '../../core/add-opener';
import type { Budget } from '../../core/api/budget-api';
import type { SavingsLine } from '../../core/api/savings-api';
import { I18n } from '../../core/i18n/i18n';
import { RecordsChanged } from '../../core/records-changed';
import { SavingsPage } from './savings-page';

const line = (overrides: Partial<SavingsLine>): SavingsLine => ({
  category: 'savings:ZZ-Car',
  kind: 'savings',
  currency: 'UAH',
  savedMinor: 0,
  depositsMinor: 0,
  withdrawalsMinor: 0,
  goal: null,
  ...overrides,
});

const CAR = line({
  category: 'savings:ZZ-Car',
  savedMinor: 145000,
  depositsMinor: 20000,
  withdrawalsMinor: -5000,
  goal: { targetMinor: 290000, dueOn: '2027-03-21' },
});
const HOLIDAY = line({ category: 'savings:ZZ-Holiday', savedMinor: 50000 });
const LATE = line({
  category: 'savings:ZZ-Late',
  savedMinor: 1000,
  goal: { targetMinor: 5000, dueOn: '2020-01-01' },
});
const POT = line({
  category: 'pot:ZZ-Cafe',
  kind: 'pot',
  savedMinor: null,
  depositsMinor: 1000,
  withdrawalsMinor: -4500,
});
const BUDGET: Budget = {
  month: '2026-11',
  period: { start: '2026-11-16', end: '2026-12-15' },
  lines: [
    { category: 'pot:ZZ-Cafe', currency: 'UAH', plannedMinor: 20000, spentMinor: 4500 },
    { category: 'pot:ZZ-Taxi', currency: 'UAH', plannedMinor: 1000, spentMinor: 74600 },
  ],
};

describe('SavingsPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => root().textContent.replace(/\s+/g, ' ');
  const card = (name: string): HTMLElement =>
    [...root().querySelectorAll<HTMLElement>('app-saving-card')].find((c) =>
      c.textContent.includes(name),
    )!;
  const button = (scope: ParentNode, word: string): HTMLButtonElement =>
    [...scope.querySelectorAll('button')].find((b) => b.textContent.trim() === word)!;

  async function settle(): Promise<void> {
    await harness.fixture.whenStable();
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  async function until(check: () => void): Promise<void> {
    await vi.waitFor(() => {
      TestBed.tick();
      harness.fixture.detectChanges();
      check();
    });
  }

  async function answer(url: string, body: unknown): Promise<void> {
    const found = await vi.waitFor(() => {
      TestBed.tick();
      const requests = http.match((req) => req.method === 'GET' && req.url === url);
      expect(requests.length).toBeGreaterThan(0);
      return requests;
    });
    for (const request of found) request.flush(body as object);
  }

  async function open(items: readonly SavingsLine[] = [CAR, HOLIDAY, LATE, POT]): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/savings', SavingsPage);
    await answer('/api/periods', {
      periods: [aPeriod()],
      current: { start: '2026-11-16', end: '2026-12-15' },
    });
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/budget', BUDGET);
    await answer('/api/savings', { items });
    await settle();
  }

  async function reloaded(items: readonly SavingsLine[]): Promise<void> {
    await answer('/api/savings', { items });
    await answer('/api/budget', BUDGET);
    await settle();
  }

  async function type(scope: ParentNode, selector: string, value: string): Promise<void> {
    const element = scope.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
    element.value = value;
    element.dispatchEvent(new Event('input'));
    element.dispatchEvent(new Event('change'));
    await settle();
  }

  async function submit(scope: ParentNode): Promise<void> {
    scope.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 21, 12));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'savings', component: SavingsPage }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('shows 50 percent and what is left of a goal, with the month amount rounded up', async () => {
    await open();
    const car = card('ZZ-Car');
    expect(car.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('50');
    expect(car.textContent).toContain('50%');
    expect(car.textContent.replace(/\s+/g, ' ')).toContain('Left 1 450.00 UAH');
    expect(car.textContent).toContain(`483.34 UAH a month`);
  });

  it('shows no percent and one Set a goal button for a saving with no goal', async () => {
    await open();
    const holiday = card('ZZ-Holiday');
    expect(holiday.querySelector('[role="progressbar"]')).toBeNull();
    expect(holiday.textContent).not.toContain('%');
    expect(button(holiday, 'Set a goal')).toBeDefined();
  });

  it('shows no monthly amount when the goal date has passed', async () => {
    await open();
    const late = card('ZZ-Late');
    expect(late.textContent).toContain('Left');
    expect(late.textContent).not.toContain('a month');
  });

  it('shows deposits and withdrawals as two lines without a minus', async () => {
    await open();
    const lines = [...card('ZZ-Car').querySelectorAll('.moves li')].map((li) =>
      li.textContent.replace(/\s+/g, ' ').trim(),
    );
    expect(lines).toEqual([`Deposits 200.00 UAH`, `Withdrawals 50.00 UAH`]);
  });

  it('opens the Move tab for Put in and for Take out with the saving', async () => {
    await open();
    const opener = TestBed.inject(AddOpener);
    button(card('ZZ-Car'), 'Put in').click();
    expect(opener.request()).toEqual({ tab: 'move', saving: 'savings:ZZ-Car' });
    button(card('ZZ-Car'), 'Take out').click();
    expect(opener.request()).toEqual({ tab: 'move', saving: 'savings:ZZ-Car', takeOut: true });
  });

  it('lists a pot apart with what it spent, got back and has left of its budget', async () => {
    await open();
    const pots = root().querySelector('.pots')!;
    const content = pots.textContent.replace(/\s+/g, ' ');
    expect(content).toContain('ZZ-Cafe');
    expect(content).toContain('Set aside for spending');
    expect(content).not.toMatch(/\bpots?\b/i);
    expect(content).toContain('Spent 45.00 UAH');
    expect(content).toContain('Got back 10.00 UAH');
    expect(content).toContain('Left in budget 155.00 UAH');
    expect(pots.querySelector('button')).toBeNull();
  });

  it('says Over by, with the warning icon, when a pot spent more than its budget', async () => {
    await open([line({ ...POT, category: 'pot:ZZ-Taxi' })]);
    const pot = root().querySelector('.pots .rest')!;
    expect(pot.textContent.replace(/\s+/g, ' ')).toContain('Over by 736.00 UAH');
    expect(pot.textContent).not.toContain('-');
    expect(pot.classList).toContain('over');
    expect(pot.querySelector('app-icon')).not.toBeNull();
  });

  it('sets a goal and loads the savings again', async () => {
    await open();
    button(card('ZZ-Holiday'), 'Set a goal').click();
    await settle();
    await type(root(), '#goal-target', '1000');
    await type(root(), '#goal-date', '2027-06-30');
    await submit(root().querySelector('app-goal-form')!);
    const req = http.expectOne('/api/savings/goals');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({
      category: 'savings:ZZ-Holiday',
      currency: 'UAH',
      targetMinor: 100000,
      dueOn: '2027-06-30',
    });
    req.flush({ targetMinor: 100000, dueOn: '2027-06-30' });
    await reloaded([CAR, line({ ...HOLIDAY, goal: { targetMinor: 100000, dueOn: '2027-06-30' } })]);
    expect(document.activeElement).toBe(button(card('ZZ-Holiday'), 'Change goal'));
    expect(card('ZZ-Holiday').querySelector('[role="progressbar"]')).not.toBeNull();
    expect(root().querySelector('app-goal-form')).toBeNull();
  });

  it('asks for a target and sends nothing when it is empty', async () => {
    await open();
    button(card('ZZ-Holiday'), 'Set a goal').click();
    await settle();
    await submit(root().querySelector('app-goal-form')!);
    expect(text()).toContain('Enter an amount.');
    http.expectNone('/api/savings/goals');
  });

  it('removes a goal', async () => {
    await open();
    button(card('ZZ-Car'), 'Remove goal').click();
    await settle();
    const req = http.expectOne(
      (r) => r.url === '/api/savings/goals' && r.params.get('category') === 'savings:ZZ-Car',
    );
    expect(req.request.method).toBe('DELETE');
    expect(req.request.params.get('currency')).toBe('UAH');
    req.flush(null, { status: 204, statusText: 'No Content' });
    await reloaded([{ ...CAR, goal: null }]);
    expect(document.activeElement).toBe(button(card('ZZ-Car'), 'Set a goal'));
    expect(card('ZZ-Car').querySelector('[role="progressbar"]')).toBeNull();
  });

  it('explains an empty page with one button that opens the name form, then shows the card', async () => {
    await open([]);
    expect(root().querySelector('app-empty-state')?.textContent).toContain('No savings yet');
    expect(root().querySelectorAll('app-empty-state button')).toHaveLength(1);
    root().querySelector<HTMLButtonElement>('app-empty-state button')!.click();
    await settle();
    expect(document.activeElement).toBe(root().querySelector('#saving-name'));
    await type(root(), '#saving-name', 'ZZ-Car');
    await submit(root().querySelector('app-new-saving-form')!);
    const req = http.expectOne('/api/savings');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ name: 'ZZ-Car' });
    req.flush({ category: 'savings:ZZ-Car', created: true });
    await reloaded([line({ category: 'savings:ZZ-Car', currency: null, savedMinor: null })]);
    expect(card('ZZ-Car')).toBeDefined();
    expect(root().querySelector('app-new-saving-form')).toBeNull();
  });

  it('creates a saving with a goal in two requests', async () => {
    await open([]);
    root().querySelector<HTMLButtonElement>('app-empty-state button')!.click();
    await settle();
    await type(root(), '#saving-name', 'ZZ-Car');
    await type(root(), '#new-goal-currency', 'USD');
    await type(root(), '#new-goal-target', '300');
    await submit(root().querySelector('app-new-saving-form')!);
    http.expectOne('/api/savings').flush({ category: 'savings:ZZ-Car', created: true });
    const goal = await vi.waitFor(() => http.expectOne('/api/savings/goals'));
    expect(goal.request.body).toEqual({
      category: 'savings:ZZ-Car',
      currency: 'USD',
      targetMinor: 30000,
      dueOn: null,
    });
    goal.flush({ targetMinor: 30000, dueOn: null });
    await reloaded([
      line({
        category: 'savings:ZZ-Car',
        currency: 'USD',
        goal: { targetMinor: 30000, dueOn: null },
      }),
    ]);
  });

  it('asks for a name and sends nothing when it is blank', async () => {
    await open([]);
    root().querySelector<HTMLButtonElement>('app-empty-state button')!.click();
    await settle();
    await submit(root().querySelector('app-new-saving-form')!);
    expect(text()).toContain('Enter a name.');
    http.expectNone('/api/savings');
  });

  it('loads the numbers again after a record is saved elsewhere', async () => {
    await open();
    TestBed.inject(RecordsChanged).notify();
    await reloaded([line({ ...HOLIDAY, savedMinor: 99900 })]);
    await until(() => expect(text()).toContain(`999.00 UAH`));
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open();
    expectNoEnglish(root(), ['UAH', 'ZZ-Car', 'ZZ-Holiday', 'ZZ-Late', 'ZZ-Cafe']);
  });
});
