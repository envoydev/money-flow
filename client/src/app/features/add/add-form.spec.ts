import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  CURRENCIES,
  aCategory,
  aLabel,
  aCell,
  aPeriod,
  aRecord,
  aSavingsLine,
  aBalance,
  aStorage,
  aUser,
} from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { AddRequest } from '../../core/add-opener';
import type { Names, Storage, UnsettledCell } from '../../core/api/api-types';
import type { Budget } from '../../core/api/budget-api';
import type { SavingsLine } from '../../core/api/savings-api';
import { PeriodsApi } from '../../core/api/periods-api';
import { Session } from '../../core/auth/session';
import { I18n } from '../../core/i18n/i18n';
import { LastUsed } from '../../core/last-used';
import { RecordsChanged } from '../../core/records-changed';
import { AddDraft, AddDraftStore } from './add-draft';
import { AddForm } from './add-form';

const RECORDS_URL = '/api/records';
const NAMES: Names = {
  categories: [
    aCategory('daily', 'sheet'),
    aCategory('cafe'),
    aCategory('income', 'sheet'),
    aCategory('ZZ-rent'),
  ],
  labels: [aLabel('ZZ-work')],
};
const STORAGES: Storage[] = [
  aStorage({ id: 3, name: 'ZZ-card' }),
  aStorage({ id: 4, name: 'ZZ-cash' }),
  aStorage({ id: 5, name: 'ZZ-old', archived: true }),
];
const NO_BUDGET: Budget = {
  month: '2026-11',
  period: { start: '2026-11-16', end: '2026-12-15' },
  lines: [],
};
const BUDGET: Budget = {
  ...NO_BUDGET,
  lines: [
    {
      category: 'daily',
      categoryKind: 'sheet',
      currency: 'UAH',
      plannedMinor: 50000,
      spentMinor: 15000,
    },
    {
      category: 'ZZ-rent',
      categoryKind: 'custom',
      currency: 'UAH',
      plannedMinor: null,
      spentMinor: 15000,
    },
  ],
};

interface Setup {
  request?: Partial<AddRequest>;
  storages?: Storage[];
  names?: Names;
  budget?: Budget | 'fail';
  savings?: SavingsLine[] | 'fail';
  cell?: UnsettledCell;
  periods?: { start: string; end: string }[];
}

describe('AddForm', () => {
  let fixture: ComponentFixture<AddForm>;
  let httpMock: HttpTestingController;
  let host: HTMLElement;

  async function answer(
    match: string | ((url: string) => boolean),
    body: object | 'fail',
  ): Promise<void> {
    const test = typeof match === 'string' ? (url: string) => url === match : match;
    const request = await vi.waitFor(() => {
      TestBed.tick();
      fixture.detectChanges();
      return httpMock.expectOne((req) => test(req.url));
    });
    if (body === 'fail') {
      request.flush(
        { error: { code: 'internal', message: 'x' } },
        { status: 500, statusText: 'Server Error' },
      );
    } else {
      request.flush(body);
    }
  }

  async function create(setup: Setup = {}): Promise<void> {
    fixture = TestBed.createComponent(AddForm);
    fixture.componentRef.setInput('request', { tab: 'spend', ...setup.request });
    host = fixture.nativeElement;
    document.body.appendChild(host);
    fixture.detectChanges();
    await answer('/api/currencies', { items: CURRENCIES.filter((c) => c.code !== 'JPY') });
    await answer('/api/storages', { items: setup.storages ?? STORAGES });
    await answer('/api/names', setup.names ?? NAMES);
    const savings = setup.savings ?? [];
    await answer('/api/savings', savings === 'fail' ? savings : { items: savings });
    if (setup.cell) await answer(`/api/unsettled/${setup.cell.id}`, setup.cell);
    if (setup.periods) {
      await answer('/api/periods', {
        current: { start: '2026-11-16', end: '2026-12-15' },
        periods: setup.periods.map((period) => aPeriod(period)),
      });
    }
    await answer('/api/budget', setup.budget === undefined ? NO_BUDGET : setup.budget);
    await tick();
  }

  async function tick(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function button(text: string): HTMLButtonElement {
    const found = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent.trim().startsWith(text),
    );
    if (!found) throw new Error(`no button ${text}`);
    return found;
  }

  async function press(text: string): Promise<void> {
    button(text).click();
    await tick();
  }

  const field = (id: string) => host.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!;

  async function type(id: string, value: string): Promise<void> {
    const element = field(id);
    element.value = value;
    element.dispatchEvent(new Event('input'));
    element.dispatchEvent(new Event('change'));
    await tick();
  }

  async function check(id: string): Promise<void> {
    host.querySelector<HTMLInputElement>(`#${id} input`)?.click();
    await tick();
  }

  async function submit(): Promise<void> {
    host.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
  }

  let sent: TestRequest;

  async function saveWith(amount: string): Promise<{ body: Record<string, unknown> }> {
    await type('add-amount', amount);
    await submit();
    sent = httpMock.expectOne(RECORDS_URL);
    return { body: sent.request.body as Record<string, unknown> };
  }

  const pressed = () =>
    Array.from(host.querySelectorAll('.tile[aria-pressed="true"], .chip[aria-pressed="true"]')).map(
      (b) => b.textContent.trim(),
    );
  const alertText = () => host.querySelector('[role="alert"]')?.textContent.trim();
  const hint = () => host.querySelector('#add-budget-hint')?.textContent.trim() ?? '';
  const drafts = () => TestBed.inject(AddDraftStore);
  const failWith = (code: string, status: number) =>
    httpMock
      .expectOne(RECORDS_URL)
      .flush({ error: { code, message: 'x' } }, { status, statusText: 'x' });
  const created = (overrides = {}) =>
    [aRecord({ id: 9, ...overrides }), { status: 201, statusText: 'Created' }] as const;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
    sessionStorage.clear();
    localStorage.clear();
    TestBed.inject(Session).signIn(aUser({ id: 7 }));
  });

  afterEach(() => {
    host.remove();
    httpMock.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('asks for a category when Other is open and left empty', async () => {
    await create();
    await type('add-amount', '5');
    await press('Other');
    await submit();

    httpMock.expectNone(RECORDS_URL);
    expect(host.querySelector('#add-category-error')?.textContent).toContain('Pick a category');
  });

  it('offers no saving and no list of money set aside as a tile, whatever its name', async () => {
    await create({
      names: {
        categories: [
          aCategory('daily', 'sheet'),
          aCategory('ZZ-List', 'pot'),
          aCategory('ZZ-Bank', 'savings'),
          aCategory('ZZ-Rent'),
        ],
        labels: [],
      },
    });

    const tiles = [...host.querySelectorAll('.tile')].map((tile) => tile.textContent.trim());
    expect(tiles).toEqual(['Everyday', 'ZZ-Rent', 'Other...']);
  });

  it('shows a requested category by its page name and saves the stored one', async () => {
    await create({
      request: { category: 'pot:ZZ-Cafe' },
      names: {
        categories: [aCategory('daily', 'sheet'), aCategory('pot:ZZ-Cafe', 'pot')],
        labels: [],
      },
    });

    expect(field('add-category').value).toBe('ZZ-Cafe');
    const { body } = await saveWith('5');
    expect(body['category']).toBe('pot:ZZ-Cafe');
  });

  it('starts as not paid yet when the request says so', async () => {
    await create({ request: { category: 'mandatory', notPaid: true } });

    expect(host.querySelector('details')?.open).toBe(true);
    const { body } = await saveWith('5');
    expect(body['direction']).toBe('planned');
  });

  it('sends the last used category and account, the typed amount and today', async () => {
    TestBed.inject(LastUsed).write(7, { category: 'cafe', account: 4 });
    await create();
    expect(pressed()).toEqual(['Cafe', 'ZZ-cash']);
    expect(document.activeElement?.id).toBe('add-amount');

    const { body } = await saveWith('240');

    expect(body).toEqual({
      occurredOn: '2026-12-07',
      amountMinor: 24000,
      currency: 'UAH',
      direction: 'spend',
      category: 'cafe',
      labels: [],
      counted: true,
      cameBack: false,
      storageId: 4,
    });
    httpMock.expectNone(RECORDS_URL);
    sent.flush(...created());
  });

  it('accepts a comma and sends a first spend as daily when nothing was used before', async () => {
    await create();
    expect(pressed()).toEqual(['Everyday']);

    const { body } = await saveWith('12,50');

    expect(body['category']).toBe('daily');
    expect(body['amountMinor']).toBe(1250);
    expect(body).not.toHaveProperty('storageId');
    sent.flush(...created());
  });

  it('drops a last used account that is archived or gone and a category that was deleted', async () => {
    TestBed.inject(LastUsed).write(7, { category: 'ZZ-gone', account: 5 });
    await create();

    expect(pressed()).toEqual(['Everyday']);
    expect(host.textContent).not.toContain('ZZ-old');
  });

  it('remembers the category and account after a save', async () => {
    await create();
    await press('Cafe');
    await press('ZZ-card');
    await saveWith('5');
    sent.flush(...created());
    await vi.waitFor(() =>
      expect(TestBed.inject(LastUsed).read(7)).toEqual({ category: 'cafe', account: 3 }),
    );
  });

  it("sends 'Not paid yet' as planned, with no account", async () => {
    TestBed.inject(LastUsed).write(7, { account: 4 });
    await create();
    await check('add-not-paid');

    expect(host.querySelector('.chips')).toBeNull();
    const { body } = await saveWith('50');

    expect(body['direction']).toBe('planned');
    expect(body).not.toHaveProperty('storageId');
    sent.flush(...created());
  });

  it("sends Income with 'Left from last period' as carry_over", async () => {
    await create();
    await press('Income');
    expect(pressed()).toEqual(['Income']);
    await check('add-left-over');
    const { body } = await saveWith('100');

    expect(body['direction']).toBe('carry_over');
    expect(body['category']).toBe('carry_over');
    expect(body).not.toHaveProperty('storageId');
    sent.flush(...created());
  });

  it.each([
    ['a reserved word', '-'],
    ['too long a name', 'Z'.repeat(61)],
  ])("saves 'Left from last period' whatever the hidden category holds: %s", async (_, typed) => {
    await create();
    await press('Income');
    await press('Other');
    await type('add-category', typed);
    await check('add-left-over');
    const { body } = await saveWith('100');

    expect(body['category']).toBe('carry_over');
    sent.flush(...created());
  });

  it('tells the pages to reload when the answer to Save is lost, and keeps the typed text', async () => {
    await create();
    const before = TestBed.inject(RecordsChanged).count();
    await saveWith('5');
    sent.error(new ProgressEvent('error'));

    await vi.waitFor(async () => {
      await tick();
      expect(alertText()).toContain('Connection lost');
    });
    expect(TestBed.inject(RecordsChanged).count()).toBe(before + 1);
    expect(field('add-amount').value).toBe('5');
  });

  it('sends an income into the income category with the chosen account', async () => {
    await create({ request: { tab: 'income', account: 3 } });

    expect(pressed()).toEqual(['Income', 'ZZ-card']);
    const { body } = await saveWith('1000');

    expect(body).toMatchObject({ direction: 'income', category: 'income', storageId: 3 });
    sent.flush(...created());
  });

  describe('the currency for a requested account', () => {
    const holding = (...codes: string[]) => [
      aStorage({
        id: 3,
        name: 'ZZ-card',
        balances: codes.map((currency) => aBalance({ currency, amountMinor: 1000 })),
      }),
    ];

    async function savedCurrency(): Promise<unknown> {
      const { body } = await saveWith('5');
      sent.flush(...created());
      return body['currency'];
    }

    it('is the first one the account holds when it lacks the default', async () => {
      await create({ request: { account: 3 }, storages: holding('USD', 'EUR') });
      expect(await savedCurrency()).toBe('USD');
    });

    it('is the default when the account holds it', async () => {
      await create({ request: { account: 3 }, storages: holding('USD', 'UAH') });
      expect(await savedCurrency()).toBe('UAH');
    });

    it('is the one the request names', async () => {
      await create({ request: { account: 3, currency: 'EUR' }, storages: holding('USD') });
      expect(await savedCurrency()).toBe('EUR');
    });

    it('is the one a restored draft names', async () => {
      drafts().save(7, DRAFT);
      await create({ request: { account: 3 }, storages: holding('USD') });
      const { body } = await saveWith('5');
      sent.flush(...created());
      expect(body['currency']).toBe('UAH');
    });

    it('stays the default for an account that is not open', async () => {
      await create({ request: { account: 99 }, storages: holding('USD') });
      expect(await savedCurrency()).toBe('UAH');
    });
  });

  it('sends a typed new category from Other, a note, labels and a refund', async () => {
    await create();
    await press('Other');
    await type('add-category', 'ZZ-new');
    await type('add-note', '  ZZ-coffee  ');
    await type('add-labels', 'ZZ-food');
    field('add-labels').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }),
    );
    await check('add-refund');
    await check('add-counted');
    const { body } = await saveWith('12.30');

    expect(body).toMatchObject({
      amountMinor: -1230,
      category: 'ZZ-new',
      note: 'ZZ-coffee',
      labels: ['ZZ-food'],
      counted: false,
    });
    sent.flush(...created());
  });

  it('sends money that came back as not counted', async () => {
    await create();
    await check('add-came-back');
    expect(host.querySelector('#add-counted')).toBeNull();

    const { body } = await saveWith('5');

    expect(body).toMatchObject({ counted: false, cameBack: true });
    sent.flush(...created());
  });

  it('takes Ukrainian names and saves the stored ones', async () => {
    TestBed.inject(I18n).setLang('uk');
    await create({
      names: {
        categories: [
          aCategory('daily', 'sheet'),
          aCategory('ZZ-Car', 'custom', null, 'ЗЗ'),
          aCategory('ZZ-Bus', 'custom', null, 'ЗЗ'),
          aCategory('pot:ZZ-Cafe', 'pot', null, 'Я'.repeat(60)),
        ],
        labels: [aLabel('ZZ-work', 'ЗЗ-робота')],
      },
    });
    const tiles = [...host.querySelectorAll('.tile')].map((tile) => tile.textContent.trim());
    expect(tiles.slice(1, 3)).toEqual(['ЗЗ (ZZ-Car)', 'ЗЗ (ZZ-Bus)']);

    await press('Інша');
    await type('add-category', 'ЗЗ');
    await type('add-amount', '12.30');
    await submit();
    httpMock.expectNone(RECORDS_URL);
    expect(host.textContent).toContain('Цю назву мають кілька категорій');

    await type('add-category', 'я'.repeat(60));
    await type('add-labels', 'ЗЗ-робота');
    const { body } = await saveWith('12.30');

    expect(body).toMatchObject({ category: 'pot:ZZ-Cafe', labels: ['ZZ-work'] });
  });

  it('saves the stored name of a category typed by its page name', async () => {
    await create();
    await press('Other');
    await type('add-category', 'Everyday');
    const { body } = await saveWith('5');

    expect(body).toMatchObject({ category: 'daily' });
    sent.flush(...created());
  });

  it("refuses the reserved category name '-' in words", async () => {
    await create();
    await press('Other');
    await type('add-category', '-');
    await type('add-amount', '5');
    await submit();

    httpMock.expectNone(RECORDS_URL);
    expect(host.querySelector('#add-category-error')?.textContent).toContain('not a category name');
  });

  it('shows no error for an empty amount before Save, and one for a wrong amount', async () => {
    await create();
    field('add-amount').dispatchEvent(new Event('blur'));
    await tick();
    expect(host.querySelector('#add-amount-error')).toBeNull();

    await type('add-amount', 'x');
    field('add-amount').dispatchEvent(new Event('blur'));
    await tick();
    expect(host.querySelector('#add-amount-error')).not.toBeNull();
  });

  it('focuses the amount and says why after an empty submit', async () => {
    await create();
    field('add-date').focus();
    await submit();

    await vi.waitFor(() => expect(document.activeElement?.id).toBe('add-amount'));
    expect(host.querySelector('#add-amount-error')?.textContent).toContain('Error: ');
    httpMock.expectNone(RECORDS_URL);
  });

  it('sends one POST for a double submit', async () => {
    await create();
    await type('add-amount', '5');
    await submit();
    await submit();

    httpMock.expectOne(RECORDS_URL).flush(...created());
  });

  it('emits saved with the record and tells the pages to reload', async () => {
    await create();
    const saved = vi.fn();
    fixture.componentInstance.saved.subscribe(saved);
    const before = TestBed.inject(RecordsChanged).count();
    await saveWith('5');
    const [record, options] = created();
    sent.flush(record, options);

    await vi.waitFor(() => expect(saved).toHaveBeenCalledWith(record));
    expect(TestBed.inject(RecordsChanged).count()).toBe(before + 1);
  });

  it('emits left from the close button and reports typed text as dirty', async () => {
    await create();
    const left = vi.fn();
    fixture.componentInstance.left.subscribe(left);
    expect(fixture.componentInstance.dirty()).toBe(false);
    await type('add-amount', '5');
    expect(fixture.componentInstance.dirty()).toBe(true);

    host.querySelector<HTMLButtonElement>('.close')?.click();

    expect(left).toHaveBeenCalledTimes(1);
  });

  it('settles the sheet cell, reads its amount and day, keeps no draft, and shows a 409', async () => {
    const cell = aCell({ id: 4, seen: '12.50', periodStart: '2026-11-16' });
    drafts().save(7, DRAFT);
    await create({ request: { cellId: 4 }, cell });

    expect(field('add-amount').value).toBe('12.50');
    expect(field('add-date').value).toBe('2026-11-16');
    await submit();
    const req = httpMock.expectOne(RECORDS_URL);
    expect(req.request.body.unsettledCellId).toBe(4);
    req.flush(
      { error: { code: 'conflict', message: 'x' } },
      { status: 409, statusText: 'Conflict' },
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(alertText()).toBe('Error: x');
    });
    expect(drafts().take(7)).toEqual(DRAFT);
  });

  it('starts on the first day of a past period and on today inside the current one', async () => {
    await create({
      request: { period: '2026-10-16' },
      periods: [{ start: '2026-10-16', end: '2026-11-15' }],
    });
    expect(field('add-date').value).toBe('2026-10-16');
  });

  it('shows a failure in words when the lists cannot be read', async () => {
    fixture = TestBed.createComponent(AddForm);
    fixture.componentRef.setInput('request', { tab: 'spend' });
    host = fixture.nativeElement;
    document.body.appendChild(host);
    fixture.detectChanges();
    await answer('/api/currencies', 'fail');
    await answer('/api/storages', { items: [] });
    await answer('/api/names', NAMES);
    await answer('/api/savings', { items: [] });
    await tick();

    expect(alertText()).toContain('could not be loaded');
    expect(host.querySelector('#add-amount')).toBeNull();
  });

  describe("the category's budget", () => {
    it('shows planned, spent and left for the chosen category and none for an income', async () => {
      await create({ budget: BUDGET });
      expect(hint()).toBe('Planned 500.00 UAH · spent 150.00 · left 350.00');
      expect(
        host.querySelector('#add-budget-hint [role="progressbar"]')?.getAttribute('aria-valuenow'),
      ).toBe('30');

      await press('Other');
      await type('add-category', 'zz-rent');
      expect(hint()).toBe('No plan for this category; spent 150.00 UAH.');
      await type('add-category', 'ZZ-new');
      expect(hint()).toBe('');
      await press('Income');
      expect(hint()).toBe('');
    });

    it('still saves when the budget cannot be read', async () => {
      await create({ budget: 'fail' });
      expect(hint()).toBe('');
      await saveWith('5');
      sent.flush(...created());
    });

    const planAlert = () => host.querySelector<HTMLElement>('app-load-failed [role="alert"]');

    it('says the plan could not be loaded and still saves the record', async () => {
      await create({ budget: 'fail' });

      expect(planAlert()?.textContent).toContain('The plan could not be loaded.');
      expect(planAlert()?.closest('[aria-live]')).toBeNull();
      await press('Income');
      expect(planAlert()).toBeNull();
      await press('Spend');
      await saveWith('5');
      sent.flush(...created());
    });

    it('asks for the plan only again and then shows the hint', async () => {
      await create({ budget: 'fail' });

      button('Try again').click();
      await answer('/api/budget', BUDGET);
      await tick();

      expect(planAlert()).toBeNull();
      expect(hint()).toBe('Planned 500.00 UAH · spent 150.00 · left 350.00');
    });

    it('keeps the focus on Try again while the plan still fails, then gives it to the form title', async () => {
      await create({ budget: 'fail' });
      button('Try again').focus();

      button('Try again').click();
      await answer('/api/budget', 'fail');
      await tick();
      expect(document.activeElement).toBe(button('Try again'));

      button('Try again').click();
      await answer('/api/budget', BUDGET);
      await tick();
      expect(document.activeElement).toBe(host.querySelector('#add-title'));
    });

    it('says in Ukrainian that the plan could not be loaded', async () => {
      TestBed.inject(I18n).setLang('uk');
      await create({ budget: 'fail' });

      expect(planAlert()?.textContent).toContain('Не вдалося завантажити план.');
      expectNoEnglish(planAlert()!);
    });
  });

  describe('the Move tab', () => {
    const SAVING_NAMES: Names = {
      categories: [aCategory('daily', 'sheet'), aCategory('savings:Bank savings', 'savings')],
      labels: [],
    };
    const activeTab = () =>
      Array.from(host.querySelectorAll('.add-form > .kinds .kind[aria-pressed="true"]')).map((b) =>
        b.textContent.trim(),
      );

    it('opens on Move with the saving of the request and a take out when asked', async () => {
      await create({
        names: SAVING_NAMES,
        request: { tab: 'move', saving: 'savings:Bank savings', takeOut: true },
      });

      expect(activeTab()).toEqual(['Move']);
      expect(field('move-saving').value).toBe('savings:Bank savings');
      expect(host.querySelector('#add-amount')).toBeNull();
      const kinds = Array.from(host.querySelectorAll('app-move-tab .kind[aria-pressed="true"]'));
      expect(kinds.map((b) => b.textContent.trim())).toEqual(['Take out']);
    });

    const PLAIN_NAMES: Names = {
      categories: [
        aCategory('daily', 'sheet'),
        aCategory('ZZ-List', 'pot'),
        aCategory('ZZ-Bank', 'savings'),
      ],
      labels: [],
    };

    it('opens on Move when the category of the list is a saving, once the names say so', async () => {
      await create({ names: PLAIN_NAMES, request: { fromList: 'ZZ-Bank', account: 4 } });

      expect(activeTab()).toEqual(['Move']);
      expect(field('move-saving').value).toBe('ZZ-Bank');
      expect(field('move-account').value).toBe('4');
      expect(host.querySelector('#add-amount')).toBeNull();
      expect(fixture.componentInstance.dirty()).toBe(false);
    });

    it.each(['ZZ-List', 'ZZ-Gone'])(
      'opens on Spend with %s when the category of the list is no saving',
      async (fromList) => {
        await create({ names: PLAIN_NAMES, request: { fromList } });

        expect(activeTab()).toEqual(['Spend']);
        expect(field('add-category').value).toBe(fromList);
        expect(fixture.componentInstance.dirty()).toBe(false);
      },
    );

    it('opens on Spend for a saving the address names', async () => {
      await create({ names: PLAIN_NAMES, request: { category: 'ZZ-Bank' } });

      expect(activeTab()).toEqual(['Spend']);
      expect(field('add-category').value).toBe('ZZ-Bank');
    });

    it('switches between Spend, Income and Move without losing the spend amount', async () => {
      await create({ names: SAVING_NAMES });
      await type('add-amount', '12');
      await press('Move');
      expect(activeTab()).toEqual(['Move']);

      await press('Spend');
      expect(activeTab()).toEqual(['Spend']);
      expect(field('add-amount').value).toBe('12');
    });

    it('has no Move for a workbook cell', async () => {
      await create({ request: { tab: 'move', cellId: 4 }, cell: aCell({ id: 4 }) });

      expect(activeTab()).toEqual(['Spend']);
      expect(
        Array.from(host.querySelectorAll('.add-form > .kinds .kind')).map((b) =>
          b.textContent.trim(),
        ),
      ).toEqual(['Spend', 'Income']);
    });

    it('is dirty once an amount is typed on the Move tab', async () => {
      await create({ names: SAVING_NAMES, request: { tab: 'move' } });
      expect(fixture.componentInstance.dirty()).toBe(false);

      await type('move-from-amount', '5');
      expect(fixture.componentInstance.dirty()).toBe(true);
    });

    it('stays dirty on the Move tab while the spend form holds a typed amount', async () => {
      await create({ names: SAVING_NAMES });
      await type('add-amount', '12');
      await press('Move');

      expect(fixture.componentInstance.dirty()).toBe(true);
    });

    const moveTab = () => host.querySelector<HTMLElement>('app-move-tab');

    it('keeps what was typed on Move while Spend is open, and stays dirty', async () => {
      await create({ names: SAVING_NAMES, request: { tab: 'move' } });
      await type('move-from-amount', '5');
      await type('move-date', '2026-12-01');
      await type('move-from-account', '4');
      await press('Spend');

      expect(fixture.componentInstance.dirty()).toBe(true);
      expect(getComputedStyle(moveTab()!).display).toBe('none');

      await press('Move');
      expect(getComputedStyle(moveTab()!).display).toBe('block');
      expect(field('move-from-amount').value).toBe('5');
      expect(field('move-date').value).toBe('2026-12-01');
      expect(field('move-from-account').value).toBe('4');
      // The Spend form was opened, so it stays in the page, hidden.
      expect(host.querySelector('#add-amount')?.closest('[hidden]')).not.toBeNull();
    });

    it.each([
      ['2026-10-16', '2026-10-16'],
      ['2026-11-16', '2026-12-07'],
    ])('starts a move for the period %s on %s from one periods read', async (period, day) => {
      // Resolved here, so a second read is counted instead of left pending.
      const periods = vi.spyOn(TestBed.inject(PeriodsApi), 'periods').mockResolvedValue({
        current: { start: '2026-11-16', end: '2026-12-15' },
        periods: [aPeriod({ start: '2026-10-16', end: '2026-11-15' })],
      });

      await create({ names: SAVING_NAMES, request: { tab: 'move', period } });

      expect(field('move-date').value).toBe(day);
      expect(periods).toHaveBeenCalledTimes(1);
    });

    it('builds the Move tab only when it is first opened', async () => {
      await create({ names: SAVING_NAMES });

      expect(moveTab()).toBeNull();
    });

    it('focuses the move amount each time Move is opened', async () => {
      await create({ names: SAVING_NAMES });
      await press('Move');
      expect(document.activeElement).toBe(field('move-from-amount'));
      await press('Spend');
      expect(document.activeElement).toBe(field('add-amount'));

      await press('Move');

      expect(document.activeElement).toBe(field('move-from-amount'));
    });

    it('starts Move afresh for a new request', async () => {
      await create({ names: SAVING_NAMES, request: { tab: 'move' } });
      await type('move-from-amount', '5');
      await press('Spend');

      fixture.componentRef.setInput('request', { tab: 'spend', account: 4 });
      await tick();

      expect(moveTab()).toBeNull();
      expect(fixture.componentInstance.dirty()).toBe(false);
      await press('Move');
      expect(field('move-from-amount').value).toBe('');
    });

    it('holds its tabs and the close button while a move is saved', async () => {
      await create({ names: SAVING_NAMES, request: { tab: 'move' } });
      await type('move-from-amount', '5');
      await submit();
      const request = httpMock.expectOne('/api/moves');
      const held = () =>
        Array.from(host.querySelectorAll<HTMLButtonElement>('.kind, .close')).map(
          (b) => b.disabled,
        );

      expect(held()).toEqual(held().map(() => true));
      expect(held()).toHaveLength(7);

      request.flush(
        { error: { code: 'internal', message: 'x' } },
        { status: 500, statusText: 'Server Error' },
      );
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(held()).toEqual(held().map(() => false));
      });
    });
  });

  it('holds its tabs and the close button while a record is saved', async () => {
    await create();
    await saveWith('5');
    const held = () =>
      Array.from(host.querySelectorAll<HTMLButtonElement>('.kind, .close')).map((b) => b.disabled);

    expect(held()).toEqual([true, true, true, true]);

    sent.flush(
      { error: { code: 'internal', message: 'x' } },
      { status: 500, statusText: 'Server Error' },
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(held()).toEqual([false, false, false, false]);
    });
  });

  it('makes text left in the label box a label before the save', async () => {
    await create();
    await type('add-labels', ' ZZ-trip ');

    const { body } = await saveWith('5');

    expect(body['labels']).toEqual(['ZZ-trip']);
    sent.flush(...created());
  });

  it('does not save a label that cannot be one, and opens the fold to say why', async () => {
    await create();
    await type('add-amount', '5');
    await type('add-labels', 'z'.repeat(61));
    await submit();

    httpMock.expectNone(RECORDS_URL);
    expect(host.querySelector<HTMLDetailsElement>('details')?.open).toBe(true);
    expect(alertText()).toContain('60');
    await vi.waitFor(() => expect(document.activeElement).toBe(field('add-labels')));
  });

  it('does not count the amount the sheet cell filled in, only another one', async () => {
    await create({ request: { cellId: 4 }, cell: aCell({ id: 4, seen: '120' }) });
    expect(field('add-amount').value).toBe('120');
    expect(fixture.componentInstance.dirty()).toBe(false);

    await type('add-amount', '125');
    expect(fixture.componentInstance.dirty()).toBe(true);
  });

  it('counts a label still in the box as typed text', async () => {
    await create();
    await type('add-labels', 'ZZ-trip');

    expect(fixture.componentInstance.dirty()).toBe(true);
  });

  it('counts a picked or typed category that is not the start one', async () => {
    await create();
    await press('ZZ-rent');
    expect(fixture.componentInstance.dirty()).toBe(true);

    await press('Everyday');
    expect(fixture.componentInstance.dirty()).toBe(false);

    await press('Other');
    expect(fixture.componentInstance.dirty()).toBe(false);
    await type('add-category', 'ZZ-new');
    expect(fixture.componentInstance.dirty()).toBe(true);
  });

  it('does not count the category the request or the tab filled in', async () => {
    await create({ request: { category: 'ZZ-rent' } });
    expect(fixture.componentInstance.dirty()).toBe(false);

    await press('Income');
    expect(fixture.componentInstance.dirty()).toBe(false);
    await press('Spend');
    expect(fixture.componentInstance.dirty()).toBe(false);
  });

  it('keeps the empty budget hint where a screen reader can hear its first words', async () => {
    await create();

    expect(hint()).toBe('');
    const region = host.querySelector('#add-budget-hint')!;
    expect(getComputedStyle(region).display).not.toBe('none');
  });

  describe('the place that paid', () => {
    const SAVINGS = [
      aSavingsLine({ currency: 'UAH' }),
      aSavingsLine({ currency: 'USD' }),
      aSavingsLine({ category: 'savings:ZZ-new', currency: null }),
      aSavingsLine({ category: 'pot:ZZ-list', kind: 'pot', savedMinor: null }),
    ];
    const names: Names = {
      ...NAMES,
      categories: [...NAMES.categories, aCategory('savings:ZZ', 'savings', null, 'ЗЗ-скарб')],
    };
    const title = () => host.querySelector('#add-paid-from-title')?.textContent.trim();
    const places = () =>
      Array.from(host.querySelectorAll('[aria-labelledby="add-paid-from-title"] .chip')).map((b) =>
        b.textContent.trim(),
      );
    const chosen = () => pressed().filter((text) => places().includes(text));

    it('sends the saving a spend was paid from, in its currency', async () => {
      await create({ storages: [], savings: SAVINGS, names });
      expect(title()).toBe('From where?');
      expect(places()).toEqual(['ZZ UAH', 'ZZ USD']);
      expect(chosen()).toEqual([]);

      await press('ZZ USD');
      const { body } = await saveWith('50');

      expect(body).toMatchObject({ saving: 'savings:ZZ', currency: 'USD', amountMinor: 5000 });
      expect(body).not.toHaveProperty('storageId');
      sent.flush(...created());
    });

    it('takes one place at a time, and a second press takes it off', async () => {
      await create({ savings: SAVINGS, names });
      expect(places()).toEqual(['ZZ-card', 'ZZ-cash', 'ZZ UAH', 'ZZ USD']);

      await press('ZZ-card');
      await press('ZZ UAH');
      expect(chosen()).toEqual(['ZZ UAH']);
      await press('ZZ-cash');
      expect(chosen()).toEqual(['ZZ-cash']);
      await press('ZZ-cash');
      await press('ZZ UAH');
      await press('ZZ UAH');
      expect(chosen()).toEqual([]);

      const { body } = await saveWith('5');
      expect(body).not.toHaveProperty('saving');
      expect(body).not.toHaveProperty('storageId');
      sent.flush(...created());
    });

    it('takes the saving off when the currency is changed by hand', async () => {
      await create({ savings: SAVINGS, names });
      await press('ZZ USD');

      await type('add-currency', 'EUR');

      expect(chosen()).toEqual([]);
      const { body } = await saveWith('5');
      expect(body).toMatchObject({ currency: 'EUR' });
      expect(body).not.toHaveProperty('saving');
      sent.flush(...created());
    });

    it.each([
      ['a second press', () => press('ZZ USD')],
      ['an account', () => press('ZZ-cash')],
      ['Income', () => press('Income')],
      ['Not paid yet', () => check('add-not-paid')],
    ])('gives the currency from before the saving back after %s', async (_, drop) => {
      await create({ savings: SAVINGS, names });
      await type('add-currency', 'EUR');
      await press('ZZ UAH');
      await press('ZZ USD');

      await drop();

      const { body } = await saveWith('500');
      expect(body).toMatchObject({ currency: 'EUR', amountMinor: 50000 });
      expect(body).not.toHaveProperty('saving');
      sent.flush(...created());
    });

    it('gives the account back when a second press takes the saving off', async () => {
      await create({ savings: SAVINGS, names });
      await press('ZZ-card');
      await press('ZZ USD');
      await press('ZZ USD');

      expect(chosen()).toEqual(['ZZ-card']);
      const { body } = await saveWith('5');
      expect(body).toMatchObject({ currency: 'UAH', storageId: 3 });
      sent.flush(...created());
    });

    it('sends no saving for a spend that is not paid yet', async () => {
      await create({ storages: [], savings: SAVINGS, names });
      await press('ZZ USD');
      await check('add-not-paid');

      expect(title()).toBeUndefined();
      const { body } = await saveWith('5');
      expect(body).toMatchObject({ direction: 'planned' });
      expect(body).not.toHaveProperty('saving');
      sent.flush(...created());
    });

    it('drops the saving on Income, which shows accounts only', async () => {
      await create({ savings: SAVINGS, names });
      await press('ZZ USD');
      await press('Income');

      expect(places()).toEqual(['ZZ-card', 'ZZ-cash']);
      const { body } = await saveWith('5');
      expect(body).toMatchObject({ direction: 'income' });
      expect(body).not.toHaveProperty('saving');
      sent.flush(...created());
      await press('Spend');
      expect(chosen()).toEqual([]);
    });

    it('chooses no saving on the next form', async () => {
      await create({ storages: [], savings: SAVINGS, names });
      await press('ZZ USD');
      await saveWith('5');
      sent.flush(...created());
      await tick();
      host.remove();

      await create({ storages: [], savings: SAVINGS, names });

      expect(chosen()).toEqual([]);
    });

    it('shows the form as before to a user with no savings', async () => {
      await create();
      expect(title()).toBe('From which account?');
      expect(places()).toEqual(['ZZ-card', 'ZZ-cash']);
      host.remove();

      await create({ storages: [] });
      expect(title()).toBeUndefined();
    });

    it('says that the savings could not be loaded, still saves, and reads them again', async () => {
      await create({ savings: 'fail', names });
      expect(alertText()).toContain('Your savings could not be loaded.');
      expect(places()).toEqual(['ZZ-card', 'ZZ-cash']);

      button('Try again').click();
      await answer('/api/savings', { items: SAVINGS });
      await tick();
      expect(alertText()).toBeUndefined();
      expect(places()).toEqual(['ZZ-card', 'ZZ-cash', 'ZZ UAH', 'ZZ USD']);

      await saveWith('5');
      sent.flush(...created());
    });

    it('shows the saving of a kept draft, also when the savings do not load', async () => {
      const draft: AddDraft = {
        ...DRAFT,
        kind: 'spend',
        category: 'cafe',
        currency: 'USD',
        saving: 'savings:ZZ',
      };
      drafts().save(7, draft);

      await create({ savings: 'fail', names });

      expect(chosen()).toEqual(['ZZ USD']);
    });

    it('speaks only Ukrainian', async () => {
      TestBed.inject(I18n).setLang('uk');
      await create({ savings: SAVINGS, names });

      expect(title()).toBe('Звідки?');
      expect(places()).toEqual(['ZZ-card', 'ZZ-cash', 'ЗЗ-скарб UAH', 'ЗЗ-скарб USD']);
      expectNoEnglish(host, ['ZZ-card', 'ZZ-cash', 'ZZ-rent', 'Cafe']);
    });
  });

  describe('the draft kept when the session ends', () => {
    it('fills the form from a draft saved for the signed-in user', async () => {
      drafts().save(7, DRAFT);
      await create();

      expect(field('add-amount').value).toBe('42.50');
      expect(pressed()).toEqual(['Income']);
      expect(host.textContent).toContain('ZZ-work');
    });

    it('keeps the draft on a 401 and drops it on any other error', async () => {
      await create();
      await type('add-amount', '5');
      await submit();
      failWith('unauthenticated', 401);
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(alertText()).toBeTruthy();
      });
      expect(drafts().take(7)?.amount).toBe('5');

      await submit();
      failWith('validation_failed', 400);
      await vi.waitFor(() => expect(alertText()).toBeTruthy());
      expect(drafts().take(7)).toBeUndefined();
    });

    it('ignores a draft of the old record form without an error', async () => {
      sessionStorage.setItem(
        'money-flow.record-draft',
        JSON.stringify({ userId: 7, draft: { amount: '9' } }),
      );
      await create();

      expect(field('add-amount').value).toBe('');
    });
  });

  it('speaks only Ukrainian in uk mode, a required error included', async () => {
    TestBed.inject(I18n).setLang('uk');
    await create({ budget: BUDGET });
    await submit();

    expect(host.textContent).toContain('Заплановано 500.00 UAH');
    expectNoEnglish(host, ['ZZ-card', 'ZZ-cash', 'ZZ-rent', 'ZZ-work', 'Cafe']);
    httpMock.expectNone(RECORDS_URL);
    localStorage.clear();
  });
});

const DRAFT: AddDraft = {
  kind: 'income',
  occurredOn: '2026-12-01',
  amount: '42.50',
  refund: false,
  currency: 'UAH',
  note: 'ZZ-salary',
  category: 'income',
  accountId: '',
  saving: '',
  labels: ['ZZ-work'],
  counted: true,
  cameBack: false,
  notPaid: false,
  leftOver: false,
};
