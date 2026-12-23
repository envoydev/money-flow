import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CURRENCIES, aCategory, aPeriod } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { AddOpener } from '../../core/add-opener';
import type { Category } from '../../core/api/api-types';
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
    {
      category: 'pot:ZZ-Cafe',
      categoryKind: 'pot',
      currency: 'UAH',
      plannedMinor: 20000,
      spentMinor: 4500,
    },
    {
      category: 'pot:ZZ-Taxi',
      categoryKind: 'pot',
      currency: 'UAH',
      plannedMinor: 1000,
      spentMinor: 74600,
    },
  ],
};

const PERIODS = {
  periods: [aPeriod()],
  current: { start: '2026-11-16', end: '2026-12-15' },
};

describe('SavingsPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;
  let names: readonly Category[];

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
    await answer('/api/periods', PERIODS);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/budget', BUDGET);
    await answer('/api/savings', { items });
    await answerNames();
    await settle();
  }

  async function answerNames(): Promise<void> {
    await answer('/api/names', { categories: names, labels: [] });
  }

  /** The page's own save reads the names too, which may hold a new saving. */
  async function reloaded(items: readonly SavingsLine[]): Promise<void> {
    await answer('/api/savings', { items });
    await answer('/api/budget', BUDGET);
    await answerNames();
    await settle();
  }

  async function savedElsewhere(items: readonly SavingsLine[]): Promise<void> {
    TestBed.inject(RecordsChanged).notify();
    await answer('/api/periods', PERIODS);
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
    names = [];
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

  it('counts the month amount again when the open tab is shown on a later day', async () => {
    await open();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');

    vi.setSystemTime(new Date(2027, 0, 25, 12));
    document.dispatchEvent(new Event('visibilitychange'));
    await answer('/api/periods', PERIODS);
    await settle();

    const shown = card('ZZ-Car').textContent.replace(/\s+/g, ' ');
    expect(shown).toContain('1 450.00 UAH a month');
    vi.restoreAllMocks();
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
    const request = { tab: 'move', saving: 'savings:ZZ-Car', currency: 'UAH' };
    expect(opener.request()).toEqual(request);
    button(card('ZZ-Car'), 'Take out').click();
    expect(opener.request()).toEqual({ ...request, takeOut: true });
  });

  it('opens Put in with the currency of the card, and with none for a saving with no money', async () => {
    const empty = line({ category: 'savings:ZZ-New', currency: null });
    await open([line({ currency: 'EUR' }), empty]);
    const opener = TestBed.inject(AddOpener);
    button(card('ZZ-Car'), 'Put in').click();
    expect(opener.request()?.currency).toBe('EUR');
    button(card('ZZ-New'), 'Put in').click();
    expect(opener.request()).toEqual({ tab: 'move', saving: 'savings:ZZ-New' });
  });

  it('names a past period when a move starts from it', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/savings?period=2026-10-16', SavingsPage);
    await answer('/api/periods', PERIODS);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/budget', BUDGET);
    await answer('/api/savings', { items: [CAR] });
    await answerNames();
    await settle();

    button(card('ZZ-Car'), 'Put in').click();

    expect(TestBed.inject(AddOpener).request()?.period).toBe('2026-10-16');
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
    await savedElsewhere([line({ ...HOLIDAY, savedMinor: 99900 })]);
    await until(() => expect(text()).toContain(`999.00 UAH`));
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open();
    expectNoEnglish(root(), ['UAH', 'ZZ-Car', 'ZZ-Holiday', 'ZZ-Late', 'ZZ-Cafe']);
  });

  const newSaving = (): HTMLElement => root().querySelector('app-new-saving-form')!;
  const openForm = (): HTMLButtonElement =>
    root().querySelector<HTMLButtonElement>('app-page-header button.new-saving')!;

  async function fillNewSaving(name: string, target: string): Promise<void> {
    openForm().click();
    await settle();
    await type(root(), '#saving-name', name);
    await type(root(), '#new-goal-target', target);
  }

  async function goalRequest() {
    return vi.waitFor(() => http.expectOne('/api/savings/goals'));
  }

  it('sets no goal on a saving that exists already, and says so', async () => {
    await open();
    await fillNewSaving('ZZ-Car', '300');
    await submit(newSaving());
    http.expectOne('/api/savings').flush({ category: 'savings:ZZ-Car', created: false });

    await until(() =>
      expect(newSaving().textContent).toContain('A saving with this name exists already.'),
    );
    http.expectNone('/api/savings/goals');
  });

  it('still sets the goal on a second Save of the saving this form made', async () => {
    await open();
    await fillNewSaving('ZZ-New', '300');
    await submit(newSaving());
    http.expectOne('/api/savings').flush({ category: 'savings:ZZ-New', created: true });
    (await goalRequest()).error(new ProgressEvent('error'));
    await reloaded([CAR]);

    await submit(newSaving());
    http.expectOne('/api/savings').flush({ category: 'savings:ZZ-New', created: false });
    (await goalRequest()).flush({ targetMinor: 30000, dueOn: null });
    await reloaded([CAR]);
    expect(root().querySelector('app-new-saving-form')).toBeNull();
  });

  it('shows the Ukrainian name of a saving, a new one at once', async () => {
    const car = aCategory('savings:ZZ-Car', 'savings', null, 'ЗЗ-авто');
    TestBed.inject(I18n).setLang('uk');
    names = [car];
    await open([CAR]);
    expect(card('ЗЗ-авто').querySelector('h3')?.textContent.trim()).toBe('ЗЗ-авто');

    await fillNewSaving('ZZ-New', '');
    await submit(newSaving());
    http.expectOne('/api/savings').flush({ category: 'savings:ZZ-New', created: true });
    names = [car, aCategory('savings:ZZ-New', 'savings', null, 'ЗЗ-нове')];
    await reloaded([CAR, line({ category: 'savings:ZZ-New' })]);

    expect(card('ЗЗ-нове').querySelector('h3')?.textContent.trim()).toBe('ЗЗ-нове');
  });

  it('shows the Ukrainian name of a Cyrillic saving in the English view', async () => {
    names = [
      aCategory('savings:ЗЗ-Зразок', 'savings', null, 'ЗЗ-Авто'),
      aCategory('savings:ZZ-Car', 'savings', null, 'ЗЗ-авто-2'),
    ];
    await open([line({ category: 'savings:ЗЗ-Зразок' }), CAR]);

    expect(card('ЗЗ-Авто').querySelector('h3')?.textContent.trim()).toBe('ЗЗ-Авто');
    expect(card('ZZ-Car').querySelector('h3')?.textContent.trim()).toBe('ZZ-Car');
  });

  it('says in Ukrainian that the saving exists already', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open();
    await fillNewSaving('ZZ-Car', '');
    await submit(newSaving());
    http.expectOne('/api/savings').flush({ category: 'savings:ZZ-Car', created: false });

    await until(() =>
      expect(newSaving().textContent).toContain('Заощадження з такою назвою вже є.'),
    );
    expectNoEnglish(newSaving(), ['UAH', 'USD', 'EUR', 'JPY']);
  });

  it('refuses a name over 52 characters, which leaves room for the prefix', async () => {
    await open();
    await fillNewSaving('Z'.repeat(53), '');
    await submit(newSaving());

    expect(newSaving().textContent).toContain('Keep the name to 52 characters.');
    http.expectNone('/api/savings');
  });

  const select = (id: string): HTMLSelectElement => root().querySelector(`#${id}`)!;
  const input = (id: string): HTMLInputElement => root().querySelector(`#${id}`)!;

  it('shows the default currency in the new saving form before anything is picked', async () => {
    await open();
    openForm().click();
    await settle();

    expect(select('new-goal-currency').value).toBe('UAH');
    expect(select('new-goal-currency').querySelector('option[selected]')).toBeNull();
  });

  it('keeps the typed goal when the list is read again', async () => {
    await open();
    button(card('ZZ-Car'), 'Change goal').click();
    await settle();
    await type(root(), '#goal-target', '4000');

    await savedElsewhere([{ ...CAR, goal: { targetMinor: 290000, dueOn: '2027-03-21' } }]);

    expect(input('goal-target').value).toBe('4000');
  });

  it('reloads the list when the answer to a new goal is lost', async () => {
    await open();
    button(card('ZZ-Car'), 'Change goal').click();
    await settle();
    await type(root(), '#goal-target', '4000');
    await submit(root().querySelector('app-goal-form')!);
    (await goalRequest()).error(new ProgressEvent('error'));

    await reloaded([CAR]);
    expect(root().querySelector('app-goal-form')?.textContent).toContain('Connection lost');
  });

  async function failRead(url: string): Promise<void> {
    const found = await vi.waitFor(() => {
      TestBed.tick();
      return http.expectOne((req) => req.method === 'GET' && req.url === url);
    });
    found.flush(null, { status: 500, statusText: 'Server Error' });
  }

  it('keeps the list and the typed goal when the read after a lost goal save fails', async () => {
    await open();
    button(card('ZZ-Car'), 'Change goal').click();
    await settle();
    await type(root(), '#goal-target', '4000');
    await submit(root().querySelector('app-goal-form')!);
    (await goalRequest()).error(new ProgressEvent('error'));

    await failRead('/api/savings');
    await failRead('/api/budget');
    await answerNames();
    await settle();

    expect(root().querySelector('app-goal-form')?.textContent).toContain('Connection lost');
    expect(input('goal-target').value).toBe('4000');
    expect(root().querySelector('.pot .rest')).not.toBeNull();
    const alerts = [...root().querySelectorAll('app-load-failed')];
    expect(alerts).toHaveLength(2);
  });

  it('keeps an open goal form and its text when Put in gives the saving a currency', async () => {
    await open([line({ category: 'savings:ZZ-New', currency: null })]);
    button(card('ZZ-New'), 'Set a goal').click();
    await settle();
    await type(root(), '#goal-target', '900');

    await savedElsewhere([line({ category: 'savings:ZZ-New', currency: 'UAH' })]);

    expect(input('goal-target')?.value).toBe('900');
    await submit(root().querySelector('app-goal-form')!);
    const req = await goalRequest();
    expect(req.request.body).toMatchObject({ currency: 'UAH', targetMinor: 90000 });
    req.flush({ targetMinor: 90000, dueOn: null });
    await reloaded([CAR]);
  });

  it('keeps the open goal form when another currency of its saving sorts before it', async () => {
    await open([CAR]);
    button(card('ZZ-Car'), 'Change goal').click();
    await settle();
    await type(root(), '#goal-target', '4000');
    const field = input('goal-target');

    await savedElsewhere([line({ category: CAR.category, currency: 'EUR' }), CAR]);

    expect(input('goal-target')).toBe(field);
    expect(field.value).toBe('4000');
    expect(root().querySelectorAll('app-saving-card')).toHaveLength(2);
  });

  it('keeps a picked goal currency when the saving gets another one', async () => {
    await open([line({ category: 'savings:ZZ-New', currency: null })]);
    button(card('ZZ-New'), 'Set a goal').click();
    await settle();
    await type(root(), '#goal-currency', 'USD');
    await type(root(), '#goal-target', '900');

    await savedElsewhere([line({ category: 'savings:ZZ-New', currency: 'UAH' })]);

    expect(select('goal-currency')?.value).toBe('USD');
    await submit(root().querySelector('app-goal-form')!);
    const req = await goalRequest();
    expect(req.request.body).toMatchObject({ currency: 'USD' });
    req.flush({ targetMinor: 90000, dueOn: null });
    await reloaded([CAR]);
  });

  async function loseCreate(name: string, listAfter: readonly SavingsLine[]): Promise<void> {
    await fillNewSaving(name, '300');
    await submit(newSaving());
    http.expectOne('/api/savings').error(new ProgressEvent('error'));
    await reloaded(listAfter);
    await submit(newSaving());
    http.expectOne('/api/savings').flush({ category: `savings:${name}`, created: false });
  }

  it('reloads after a lost create, and the retry goes on with the goal', async () => {
    await open();
    const made = line({ category: 'savings:ZZ-New' });
    await loseCreate('ZZ-New', [CAR, made]);

    (await goalRequest()).flush({ targetMinor: 30000, dueOn: null });
    await reloaded([CAR, made]);
    expect(root().querySelector('app-new-saving-form')).toBeNull();
  });

  it('still says that a saving exists when it did before the lost create', async () => {
    await open();
    await loseCreate('zz-car', [CAR]);

    await until(() =>
      expect(newSaving().textContent).toContain('A saving with this name exists already.'),
    );
    http.expectNone('/api/savings/goals');
  });

  it('edits one currency of a saving that has two', async () => {
    const warn = vi.spyOn(console, 'warn');
    await open([HOLIDAY, line({ ...HOLIDAY, currency: 'EUR' }), POT, { ...POT, currency: 'EUR' }]);
    const second = (): HTMLElement =>
      root().querySelectorAll<HTMLElement>('app-saving-card')[1] as HTMLElement;
    button(second(), 'Set a goal').click();
    await settle();

    expect(root().querySelectorAll('app-goal-form')).toHaveLength(1);
    expect(second().querySelector('app-goal-form')).not.toBeNull();
    button(second(), 'Cancel').click();
    await settle();
    expect(document.activeElement).toBe(button(second(), 'Set a goal'));
    expect(warn.mock.calls.join(' ')).not.toContain('NG0955');
    warn.mockRestore();
  });

  it('keeps the focus on the card when a first goal gives the saving a currency', async () => {
    const empty = line({ category: 'savings:ZZ-Bike', currency: null, savedMinor: null });
    await open([empty]);
    button(card('ZZ-Bike'), 'Set a goal').click();
    await settle();
    await type(root(), '#goal-target', '10');
    await submit(root().querySelector('app-goal-form')!);
    http.expectOne('/api/savings/goals').flush({ targetMinor: 1000, dueOn: null });
    await reloaded([
      line({
        category: 'savings:ZZ-Bike',
        currency: 'UAH',
        goal: { targetMinor: 1000, dueOn: null },
      }),
    ]);

    expect(document.activeElement).toBe(button(card('ZZ-Bike'), 'Change goal'));
  });

  it('keeps the goal form open while its save runs', async () => {
    await open();
    button(card('ZZ-Holiday'), 'Set a goal').click();
    await settle();
    await type(root(), '#goal-target', '10');
    await submit(root().querySelector('app-goal-form')!);
    const req = http.expectOne('/api/savings/goals');

    const cancel = button(root().querySelector('app-goal-form')!, 'Cancel');
    expect(cancel.getAttribute('aria-disabled')).toBe('true');
    cancel.click();
    button(card('ZZ-Holiday'), 'Set a goal').click();
    button(card('ZZ-Late'), 'Change goal').click();
    await settle();
    expect(card('ZZ-Holiday').querySelector('app-goal-form')).not.toBeNull();

    req.flush({ targetMinor: 1000, dueOn: null });
    await reloaded([CAR]);
  });

  it('keeps the new saving form open while its save runs', async () => {
    await open();
    await fillNewSaving('ZZ-New', '');
    await submit(newSaving());
    const req = http.expectOne('/api/savings');

    expect(openForm().getAttribute('aria-disabled')).toBe('true');
    openForm().click();
    await settle();
    expect(root().querySelector('app-new-saving-form')).not.toBeNull();

    req.flush({ category: 'savings:ZZ-New', created: true });
    await reloaded([CAR]);
  });

  it('closes the goal form of a goal that is removed, so Save cannot write it back', async () => {
    await open([CAR]);
    button(card('ZZ-Car'), 'Change goal').click();
    await settle();
    button(card('ZZ-Car'), 'Remove goal').click();
    await settle();
    expect(root().querySelector('app-goal-form')).toBeNull();

    http.expectOne((r) => r.method === 'DELETE').flush(null, { status: 204, statusText: 'OK' });
    await reloaded([{ ...CAR, goal: null }]);
    expect(root().querySelector('app-goal-form')).toBeNull();
    expect(document.activeElement).toBe(button(card('ZZ-Car'), 'Set a goal'));
  });

  it('keeps the goal form of another saving when a goal is removed', async () => {
    await open([CAR, HOLIDAY]);
    button(card('ZZ-Holiday'), 'Set a goal').click();
    await settle();
    await type(root(), '#goal-target', '700');
    button(card('ZZ-Car'), 'Remove goal').click();
    await settle();
    http.expectOne((r) => r.method === 'DELETE').flush(null, { status: 204, statusText: 'OK' });
    await reloaded([{ ...CAR, goal: null }, HOLIDAY]);

    expect(input('goal-target')?.value).toBe('700');
  });

  it('removes no goal while a goal save runs', async () => {
    await open([CAR]);
    button(card('ZZ-Car'), 'Change goal').click();
    await settle();
    await submit(root().querySelector('app-goal-form')!);
    const save = await goalRequest();

    const remove = button(card('ZZ-Car'), 'Remove goal');
    expect(remove.getAttribute('aria-disabled')).toBe('true');
    remove.click();
    await settle();
    http.expectNone((r) => r.method === 'DELETE');

    save.flush({ targetMinor: 290000, dueOn: null });
    await reloaded([CAR]);
  });

  it('opens no goal form by itself when a saving that lost its last goal gets money', async () => {
    await open([CAR]);
    button(card('ZZ-Car'), 'Change goal').click();
    await settle();

    await savedElsewhere([line({ currency: null })]);
    await savedElsewhere([CAR]);

    expect(root().querySelector('app-goal-form')).toBeNull();
  });

  it('reloads after a removal whose answer was lost, and drops the error at the next action', async () => {
    await open();
    button(card('ZZ-Car'), 'Remove goal').click();
    await settle();
    http.expectOne((r) => r.method === 'DELETE').error(new ProgressEvent('error'));
    await reloaded([CAR, HOLIDAY]);
    expect(root().querySelector('.problem')?.textContent).toContain('Connection lost');

    button(card('ZZ-Holiday'), 'Set a goal').click();
    await settle();
    expect(root().querySelector('.problem')).toBeNull();
  });

  it('offers to try again, in place of Loading, when the periods cannot be read', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/savings', SavingsPage);
    await answer('/api/currencies', { items: CURRENCIES });
    const periods = await vi.waitFor(() => {
      TestBed.tick();
      return http.expectOne((req) => req.url === '/api/periods');
    });
    periods.error(new ProgressEvent('error'));
    await answerNames();
    await settle();

    expect(root().querySelector('app-load-failed')).not.toBeNull();
    expect(text()).not.toContain('Loading savings');

    button(root().querySelector('app-load-failed')!, 'Try again').click();
    await answer('/api/periods', PERIODS);
    await answer('/api/budget', BUDGET);
    await answer('/api/savings', { items: [CAR] });
    await settle();
    expect(card('ZZ-Car')).toBeDefined();
  });

  async function fail(url: string): Promise<void> {
    const found = await vi.waitFor(() => {
      TestBed.tick();
      return http.expectOne((req) => req.url === url);
    });
    found.flush('', { status: 500, statusText: 'Server Error' });
  }

  async function openFailing(failing: '/api/budget' | '/api/currencies'): Promise<void> {
    const bodies = {
      '/api/periods': {
        periods: [aPeriod()],
        current: { start: '2026-11-16', end: '2026-12-15' },
      },
      '/api/currencies': { items: CURRENCIES },
      '/api/budget': BUDGET,
      '/api/savings': { items: [CAR, POT] },
    };
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/savings', SavingsPage);
    for (const [url, body] of Object.entries(bodies)) {
      await (url === failing ? fail(url) : answer(url, body));
    }
    await answerNames();
    await settle();
  }

  it('keeps the list and asks only the budget again when the budget cannot be read', async () => {
    await openFailing('/api/budget');
    const alert = root().querySelector('.pots app-load-failed')!;
    expect(alert?.textContent).toContain('What is left in the budget could not be loaded.');
    expect(card('ZZ-Car')).toBeDefined();

    button(alert, 'Try again').click();
    TestBed.tick();
    const requests = http.match(() => true);
    expect(requests.map((req) => req.request.url)).toEqual(['/api/budget']);
    requests[0]!.flush(BUDGET);
    await settle();
    expect(root().querySelector('app-load-failed')).toBeNull();
    expect(text()).toContain('Left in budget 155.00 UAH');
  });

  it('shows one alert and opens no new saving form when the currencies cannot be read', async () => {
    await openFailing('/api/currencies');
    expect(root().querySelector('app-saving-card')).toBeNull();
    expect(root().querySelectorAll('app-load-failed')).toHaveLength(1);
    const add = root().querySelector<HTMLButtonElement>('.new-saving')!;
    expect(add.getAttribute('aria-disabled')).toBe('true');

    add.click();
    await settle();
    expect(add.getAttribute('aria-expanded')).toBe('false');
    expect(root().querySelector('app-new-saving-form')).toBeNull();

    button(root().querySelector('app-load-failed')!, 'Try again').click();
    TestBed.tick();
    expect(http.match(() => true).map((req) => req.request.url)).toEqual(['/api/currencies']);
  });

  it('says in Ukrainian that the budget could not be read', async () => {
    TestBed.inject(I18n).setLang('uk');
    await openFailing('/api/budget');
    expect(root().querySelector('.pots app-load-failed')).not.toBeNull();
    expectNoEnglish(root(), ['UAH', 'ZZ-Car', 'ZZ-Cafe']);
  });

  async function pump(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  it('reads the list again for a write made while it loads', async () => {
    await open();
    const remove = async (name: string): Promise<void> => {
      button(card(name), 'Remove goal').click();
      await pump();
      http
        .expectOne((r) => r.method === 'DELETE')
        .flush(null, { status: 204, statusText: 'No Content' });
      await pump();
    };
    await remove('ZZ-Car');
    const first = http.match((r) => r.method === 'GET');
    const bodies: Readonly<Record<string, object>> = {
      '/api/savings': { items: [CAR, LATE] },
      '/api/budget': BUDGET,
      '/api/names': { categories: names, labels: [] },
    };
    expect(first.map(({ request }) => request.url).sort()).toEqual(Object.keys(bodies).sort());

    await remove('ZZ-Late');
    for (const read of first) read.flush(bodies[read.request.url]!);

    await reloaded([{ ...CAR, goal: null }]);
  });
});
