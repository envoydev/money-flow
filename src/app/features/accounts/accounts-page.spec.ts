import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MatMenuHarness } from '@angular/material/menu/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CURRENCIES, aBalance, aStorage } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { AddOpener } from '../../core/add-opener';
import { problemText } from '../../core/api/api-error';
import type { Storage } from '../../core/api/api-types';
import { localToday } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { RecordsChanged } from '../../core/records-changed';
import { AccountsPage } from './accounts-page';

const BANK = aStorage({
  id: 1,
  name: 'ZZ-Bank',
  balances: [
    aBalance({ currency: 'UAH', amountMinor: 125000 }),
    aBalance({ currency: 'USD', amountMinor: -4000 }),
  ],
});
const CASH = aStorage({
  id: 2,
  name: 'ZZ-Cash',
  kind: 'wallet',
  balances: [aBalance({ currency: 'UAH', amountMinor: 5000 })],
});
const OLD = aStorage({ id: 3, name: 'ZZ-Old', archived: true, balances: [] });
const NBSP = '\u00a0';

describe('AccountsPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => root().textContent.replace(/\s+/g, ' ');
  const card = (name: string): HTMLElement =>
    [...root().querySelectorAll<HTMLElement>('app-account-card')].find((c) =>
      c.querySelector('h3')?.textContent.includes(name),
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

  const listRead = (): TestRequest =>
    http.expectOne((req) => req.method === 'GET' && req.url === '/api/storages');

  async function open(storages: readonly Storage[] = [BANK, CASH, OLD]): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/accounts', AccountsPage);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: storages });
    await settle();
  }

  async function menuOf(name: string): Promise<MatMenuHarness> {
    const menus = await TestbedHarnessEnvironment.loader(harness.fixture).getAllHarnesses(
      MatMenuHarness,
    );
    for (const menu of menus) {
      const label = await (await menu.host()).getAttribute('aria-label');
      if (label?.includes(name)) return menu;
    }
    throw new Error(`no menu for ${name}`);
  }

  async function choose(name: string, item: RegExp): Promise<void> {
    const menu = await menuOf(name);
    await menu.open();
    await menu.clickItem({ text: item });
    await settle();
  }

  async function reloaded(storages: readonly Storage[] = [BANK, CASH, OLD]): Promise<void> {
    await answer('/api/storages', { items: storages });
    await settle();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'accounts', component: AccountsPage }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('gives one total per currency and never adds two currencies together', async () => {
    await open([BANK, CASH, OLD]);
    const totals = [...root().querySelectorAll('.totals li')].map((li) => li.textContent.trim());
    expect(totals).toEqual([`1${NBSP}300.00 UAH`, `-40.00 USD`]);
  });

  it('shows a negative balance as a debt and keeps its sign', async () => {
    await open();
    const line = card('ZZ-Bank').querySelector('.balance.debt');
    expect(line?.textContent).toContain('Debt');
    expect(line?.textContent).toContain('-40.00 USD');
    expect(card('ZZ-Cash').querySelector('.debt')).toBeNull();
  });

  it('lists an archived account apart, with Restore in its menu', async () => {
    await open();
    expect(root().querySelector('.archived')?.textContent).toContain('ZZ-Old');
    await choose('ZZ-Old', /Restore/);
    const req = http.expectOne('/api/storages/3');
    expect(req.request.body).toEqual({ archived: false });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await reloaded([BANK, CASH, { ...OLD, archived: false }]);
    expect(text()).toContain('Account restored.');
    expect(root().querySelector('.archived')).toBeNull();
  });

  it('renames through the menu, says so, and returns focus to the menu button', async () => {
    await open();
    const cash = card('ZZ-Cash');
    await choose('ZZ-Cash', /Rename/);
    const input = cash.querySelector('input')!;
    expect(document.activeElement).toBe(input);
    input.value = 'ZZ-Purse';
    input.dispatchEvent(new Event('input'));
    await settle();
    button(cash, 'Save').click();
    await settle();
    const req = http.expectOne('/api/storages/2');
    expect(req.request.body).toEqual({ name: 'ZZ-Purse' });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await until(() => expect(text()).toContain('Account renamed.'));
    await reloaded([BANK, { ...CASH, name: 'ZZ-Purse' }, OLD]);
    await until(() =>
      expect(document.activeElement?.getAttribute('aria-label')).toContain('ZZ-Purse'),
    );
  });

  it('sends nothing for a blank name and puts focus on the name field', async () => {
    await open();
    const cash = card('ZZ-Cash');
    await choose('ZZ-Cash', /Rename/);
    const input = cash.querySelector('input')!;
    input.value = '  ';
    input.dispatchEvent(new Event('input'));
    await settle();
    button(cash, 'Save').click();
    await settle();
    expect(text()).toContain('Enter a name.');
    await until(() => expect(document.activeElement).toBe(input));
  });

  describe('the day of a balance', () => {
    const DATED = aStorage({
      id: 1,
      name: 'ZZ-Bank',
      balances: [
        aBalance({ amountMinor: 125000, asOf: '2026-03-10', fromBank: true }),
        aBalance({ currency: 'USD', amountMinor: 4000, asOf: '2026-04-02' }),
      ],
    });
    const lines = (name: string): string[] =>
      [...card(name).querySelectorAll('.balance')].map((li) =>
        [...li.children].map((part) => part.textContent.replace(/\s+/g, ' ').trim()).join(' '),
      );

    it('says whether the bank or you counted it, and is silent with no day', async () => {
      await open([DATED, CASH]);

      expect(lines('ZZ-Bank')).toEqual([
        '1 250.00 UAH Bank balance of 10 Mar 2026',
        '40.00 USD Your count of 2 Apr 2026',
      ]);
      expect(lines('ZZ-Cash')).toEqual(['50.00 UAH']);
    });

    it('is asked for with the day of today', async () => {
      harness = await RouterTestingHarness.create();
      await harness.navigateByUrl('/accounts', AccountsPage);
      await answer('/api/currencies', { items: CURRENCIES });
      const read = await vi.waitFor(() => {
        TestBed.tick();
        return listRead();
      });
      expect(read.request.params.get('today')).toBe(localToday());
      read.flush({ items: [DATED] });
      await settle();
    });

    it('speaks only Ukrainian, the open form too', async () => {
      TestBed.inject(I18n).setLang('uk');
      await open([DATED]);
      expect(lines('ZZ-Bank')).toEqual([
        '1 250.00 UAH Залишок банку на 10 бер. 2026',
        '40.00 USD Ваш підрахунок від 2 квіт. 2026',
      ]);
      await choose('ZZ-Bank', /Вказати залишок/);
      expectNoEnglish(root(), [...CURRENCIES.map((c) => c.code), 'ZZ-Bank']);
    });
  });

  describe('Set the balance', () => {
    const SET = '/api/storages/2/balance';

    function fill(scope: ParentNode, selector: string, value: string): void {
      const field = scope.querySelector<HTMLInputElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
    }

    async function save(amount: string): Promise<void> {
      fill(card('ZZ-Cash'), '#balance-amount-2', amount);
      await settle();
      button(card('ZZ-Cash'), 'Save').click();
      await settle();
    }

    it('sends the amount of today, says so, reads the list again and returns the focus', async () => {
      await open();
      await choose('ZZ-Cash', /Set the balance/);
      const amount = card('ZZ-Cash').querySelector<HTMLInputElement>('#balance-amount-2')!;
      expect(document.activeElement).toBe(amount);
      const hint = root().querySelector(`#${amount.getAttribute('aria-describedby')}`);
      expect(hint?.textContent).toContain('First add the payments that you already made today.');
      await save('1234,5');

      const req = http.expectOne(SET);
      expect(req.request.method).toBe('PUT');
      expect(req.request.body).toEqual({
        currency: 'UAH',
        amountMinor: 123450,
        today: localToday(),
      });
      req.flush(null, { status: 204, statusText: 'No Content' });
      await until(() => expect(text()).toContain('Balance saved.'));
      const counted = aBalance({ amountMinor: 123450, asOf: localToday() });
      await reloaded([BANK, { ...CASH, balances: [counted] }, OLD]);
      expect(card('ZZ-Cash').textContent).toContain('Your count of');
      expect(card('ZZ-Cash').querySelector('form')).toBeNull();
      expect(document.activeElement?.getAttribute('aria-label')).toContain('ZZ-Cash');
    });

    it('takes 0 for an empty account', async () => {
      await open();
      await choose('ZZ-Cash', /Set the balance/);
      await save('0');

      const req = http.expectOne(SET);
      expect(req.request.body).toMatchObject({ amountMinor: 0 });
      req.flush(null, { status: 204, statusText: 'No Content' });
      await reloaded();
    });

    it('sends a debt with a minus, in the currency that you choose', async () => {
      await open();
      await choose('ZZ-Cash', /Set the balance/);
      fill(card('ZZ-Cash'), 'select', 'JPY');
      card('ZZ-Cash').querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
      await save('300');

      const req = http.expectOne(SET);
      expect(req.request.body).toMatchObject({ currency: 'JPY', amountMinor: -300 });
      req.flush(null, { status: 204, statusText: 'No Content' });
      await reloaded();
    });

    it('sends nothing for an empty amount and puts the focus on it', async () => {
      await open();
      await choose('ZZ-Cash', /Set the balance/);
      button(card('ZZ-Cash'), 'Save').click();
      await settle();

      expect(card('ZZ-Cash').querySelector('.field-error')).not.toBeNull();
      await until(() => expect(document.activeElement?.id).toBe('balance-amount-2'));
    });

    it('sends nothing while the digits of the currency are not known', async () => {
      harness = await RouterTestingHarness.create();
      await harness.navigateByUrl('/accounts', AccountsPage);
      await answer('/api/currencies', { items: [] });
      await answer('/api/storages', { items: [CASH] });
      await settle();
      await choose('ZZ-Cash', /Set the balance/);
      await save('100');

      expect(card('ZZ-Cash').querySelector('.field-error')?.textContent).toContain(
        'Choose a currency.',
      );
    });

    it('closes with Cancel, sends nothing and returns the focus', async () => {
      await open();
      await choose('ZZ-Cash', /Set the balance/);
      button(card('ZZ-Cash'), 'Cancel').click();
      await settle();

      expect(card('ZZ-Cash').querySelector('form')).toBeNull();
      expect(document.activeElement?.getAttribute('aria-label')).toContain('ZZ-Cash');
    });

    it('keeps the form and reads the list again when the answer is lost', async () => {
      await open();
      await choose('ZZ-Cash', /Set the balance/);
      await save('100');
      http.expectOne(SET).error(new ProgressEvent('error'));
      await reloaded();

      expect(card('ZZ-Cash').querySelector('[role="alert"]')?.textContent).toContain(
        'Connection lost',
      );
      expect(card('ZZ-Cash').querySelector('form')).not.toBeNull();
    });
  });

  it('archives through the menu, says so and moves focus to the list heading', async () => {
    await open();
    await choose('ZZ-Cash', /Archive/);
    const req = http.expectOne('/api/storages/2');
    expect(req.request.body).toEqual({ archived: true });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await reloaded([BANK, { ...CASH, archived: true }, OLD]);
    await until(() => expect(text()).toContain('Account archived.'));
    expect(document.activeElement?.id).toBe('accounts-heading');
  });

  it('asks before it deletes, then deletes and says so', async () => {
    await open();
    await choose('ZZ-Cash', /Delete/);
    expect(text()).toContain('Delete ZZ-Cash?');
    http.expectNone('/api/storages/2');
    button(card('ZZ-Cash'), 'Yes, delete').click();
    await settle();
    http.expectOne('/api/storages/2').flush(null, { status: 204, statusText: 'No Content' });
    await reloaded([BANK, OLD]);
    await until(() => expect(text()).toContain('Account deleted.'));
    expect(card('ZZ-Cash')).toBeUndefined();
  });

  it('names Archive as the way when a delete is refused, and keeps the card', async () => {
    await open();
    await choose('ZZ-Cash', /Delete/);
    button(card('ZZ-Cash'), 'Yes, delete').click();
    await settle();
    http
      .expectOne('/api/storages/2')
      .flush(
        { error: { code: 'conflict', reason: 'storage_in_use', message: 'server words' } },
        { status: 409, statusText: 'Conflict' },
      );
    await until(() =>
      expect(card('ZZ-Cash').querySelector('[role="alert"]')?.textContent).toContain(
        'Archive it to hide it',
      ),
    );
    expect(text()).not.toContain('server words');
    expect(document.activeElement?.getAttribute('aria-label')).toContain('ZZ-Cash');
  });

  it('keeps the new account form open while its save runs', async () => {
    await open();
    button(root(), 'Add account').click();
    await settle();
    const name = root().querySelector<HTMLInputElement>('#account-name')!;
    name.value = 'ZZ-New';
    name.dispatchEvent(new Event('input'));
    await settle();
    root().querySelector('app-account-form form')!.dispatchEvent(new Event('submit'));
    await settle();

    const close = button(root(), 'Close');
    expect(close.getAttribute('aria-disabled')).toBe('true');
    close.click();
    await settle();
    expect(root().querySelector('app-account-form')).not.toBeNull();

    http.expectOne('/api/storages').flush(BANK);
    await reloaded();
    expect(root().querySelector('app-account-form')).toBeNull();
  });

  it('gives the reason when a rename is refused with one', async () => {
    await open();
    const cash = card('ZZ-Cash');
    await choose('ZZ-Cash', /Rename/);
    button(cash, 'Save').click();
    await settle();
    http
      .expectOne('/api/storages/2')
      .flush(
        { error: { code: 'not_found', reason: 'storage_missing', message: 'server words' } },
        { status: 404, statusText: 'Not Found' },
      );

    await until(() =>
      expect(root().querySelector('[role="alert"]')?.textContent).toContain(
        'That account no longer exists.',
      ),
    );
  });

  async function deleteLastAccount(): Promise<void> {
    await open([CASH]);
    await choose('ZZ-Cash', /Delete/);
    button(card('ZZ-Cash'), 'Yes, delete').click();
    await settle();
    http.expectOne('/api/storages/2').flush(null, { status: 204, statusText: 'No Content' });
    await until(() => expect(text()).toContain('Account deleted.'));
  }

  const emptyButton = () => root().querySelector<HTMLButtonElement>('app-empty-state button');

  it('moves focus to Add account once the last account has left the list', async () => {
    await deleteLastAccount();

    await reloaded([]);

    await until(() => expect(document.activeElement).toBe(emptyButton()));
  });

  it('leaves the focus where the user moved it while the last account leaves', async () => {
    await deleteLastAccount();
    const move = button(root(), 'Move money');
    move.focus();

    await reloaded([]);

    expect(emptyButton()).not.toBeNull();
    expect(document.activeElement).toBe(move);
  });

  it('does not take the focus at the first load of an empty page', async () => {
    await open([]);

    expect(emptyButton()).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('explains an empty page with one button that opens the form', async () => {
    await open([]);
    expect(root().querySelector('app-empty-state')?.textContent).toContain('No accounts yet');
    expect(root().querySelectorAll('app-empty-state button')).toHaveLength(1);
    expect(root().querySelector('app-account-form')).toBeNull();
    root().querySelector<HTMLButtonElement>('app-empty-state button')!.click();
    await settle();
    expect(root().querySelector('app-account-form')).not.toBeNull();
  });

  it('adds an account, says so and loads the list again', async () => {
    await open([]);
    root().querySelector<HTMLButtonElement>('app-empty-state button')!.click();
    await settle();
    const name = root().querySelector<HTMLInputElement>('#account-name')!;
    name.value = 'ZZ-New';
    name.dispatchEvent(new Event('input'));
    await settle();
    root()
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    const req = http.expectOne('/api/storages');
    expect(req.request.body).toMatchObject({ name: 'ZZ-New' });
    req.flush(aStorage({ id: 9, name: 'ZZ-New' }), { status: 201, statusText: 'Created' });
    await until(() => expect(text()).toContain('Account added.'));
    await reloaded([aStorage({ id: 9, name: 'ZZ-New' })]);
    expect(card('ZZ-New')).toBeDefined();
  });

  async function addFirstAccount(): Promise<void> {
    await open([]);
    root().querySelector<HTMLButtonElement>('app-empty-state button')!.click();
    await settle();
    const name = root().querySelector<HTMLInputElement>('#account-name')!;
    name.value = 'ZZ-New';
    name.dispatchEvent(new Event('input'));
    await settle();
    root()
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    http
      .expectOne('/api/storages')
      .flush(aStorage({ id: 9, name: 'ZZ-New' }), { status: 201, statusText: 'Created' });
    await until(() => expect(text()).toContain('Account added.'));
  }

  const added = [aStorage({ id: 9, name: 'ZZ-New' })];

  it('moves focus to the list heading once the first account is in the list', async () => {
    await addFirstAccount();

    await reloaded(added);

    await until(() => expect(document.activeElement?.id).toBe('accounts-heading'));
  });

  it('leaves the focus where the user moved it while the first list loads', async () => {
    await addFirstAccount();
    const move = button(root(), 'Move money');
    move.focus();

    await reloaded(added);

    expect(document.activeElement).toBe(move);
  });

  it('does not take the focus when the control the user moved to leaves the page', async () => {
    await addFirstAccount();
    root().querySelector<HTMLButtonElement>('app-empty-state button')!.focus();

    await reloaded(added);

    expect(root().querySelector('#accounts-heading')).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('forgets the list heading when the read after the first account fails', async () => {
    await addFirstAccount();
    const failing = await vi.waitFor(() => {
      TestBed.tick();
      return listRead();
    });
    failing.flush('', { status: 500, statusText: 'Server Error' });
    await settle();

    TestBed.inject(RecordsChanged).notify();
    await reloaded(added);

    expect(root().querySelector('#accounts-heading')).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('opens the Move tab from Move money', async () => {
    await open();
    const opener = TestBed.inject(AddOpener);
    button(root(), 'Move money').click();
    expect(opener.request()).toEqual({ tab: 'move' });
  });

  it('loads the numbers again after a record is saved elsewhere', async () => {
    await open();
    TestBed.inject(RecordsChanged).notify();
    await reloaded([
      BANK,
      { ...CASH, balances: [aBalance({ currency: 'UAH', amountMinor: 9900 })] },
      OLD,
    ]);
    expect(text()).toContain('99.00 UAH');
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open();
    expectNoEnglish(root(), ['UAH', 'USD', 'ZZ-Bank', 'ZZ-Cash', 'ZZ-Old']);
  });

  it('keeps the warning of a lost answer through the reload that follows it', async () => {
    await open();
    const cash = card('ZZ-Cash');
    await choose('ZZ-Cash', /Rename/);
    button(cash, 'Save').click();
    await settle();
    http.expectOne('/api/storages/2').error(new ProgressEvent('error'));
    await reloaded([BANK, { ...CASH }, OLD]);

    expect(cash.querySelector('[role="alert"]')?.textContent).toContain('Connection lost');
  });

  it('does not call balances out of date when the currencies fail at the first load', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/accounts', AccountsPage);
    await answer('/api/storages', { items: [BANK] });
    const failing = await vi.waitFor(() => {
      TestBed.tick();
      return http.expectOne('/api/currencies');
    });
    failing.flush('', { status: 500, statusText: 'Server Error' });
    await settle();

    expect(root().querySelector('.problem')).not.toBeNull();
    expect(text()).not.toContain('out of date');

    button(root(), 'Try again').click();
    TestBed.tick();
    const requests = http.match(() => true);
    expect(requests.map((req) => req.request.url)).toEqual(['/api/currencies']);
    requests[0]!.flush({ items: CURRENCIES });
    await settle();
    expect(card('ZZ-Bank')).toBeDefined();
  });

  it('keeps the balances, marked out of date, when a reload of them fails', async () => {
    await open();
    TestBed.inject(RecordsChanged).notify();
    const failing = await vi.waitFor(() => {
      TestBed.tick();
      return listRead();
    });
    failing.flush('', { status: 500, statusText: 'Server Error' });
    await settle();

    expect(card('ZZ-Bank')).toBeDefined();
    expect(text()).toContain('these balances may be out of date');
  });

  async function pump(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  it('reads the accounts again for a write made while they load', async () => {
    await open();
    const rename = async (name: string, id: number): Promise<void> => {
      // By hand: the menu harness waits for every request, and one is held open here.
      const scope = card(name);
      scope.querySelector<HTMLButtonElement>('button[aria-label*="ZZ-"]')!.click();
      await pump();
      [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
        .find((item) => /Rename/.test(item.textContent))!
        .click();
      await pump();
      button(scope, 'Save').click();
      await pump();
      http.expectOne(`/api/storages/${id}`).flush({});
      await pump();
    };
    await rename('ZZ-Cash', 2);
    const first = listRead();

    await rename('ZZ-Bank', 1);
    first.flush({ items: [BANK, CASH] });

    await reloaded([BANK, CASH]);
  });

  it('says the server cannot be reached when the accounts do not load offline', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/accounts', AccountsPage);
    await answer('/api/currencies', { items: CURRENCIES });
    const failing = await vi.waitFor(() => {
      TestBed.tick();
      return listRead();
    });
    failing.error(new ProgressEvent('error'));
    await settle();

    expect(root().querySelector('.problem')?.textContent).toContain(problemText('network'));
  });
});
