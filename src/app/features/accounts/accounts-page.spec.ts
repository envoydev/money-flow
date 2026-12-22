import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MatMenuHarness } from '@angular/material/menu/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CURRENCIES, aStorage } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { AddOpener } from '../../core/add-opener';
import type { Storage } from '../../core/api/api-types';
import { I18n } from '../../core/i18n/i18n';
import { RecordsChanged } from '../../core/records-changed';
import { AccountsPage } from './accounts-page';

const BANK = aStorage({
  id: 1,
  name: 'ZZ-Bank',
  balances: [
    { currency: 'UAH', amountMinor: 125000 },
    { currency: 'USD', amountMinor: -4000 },
  ],
});
const CASH = aStorage({
  id: 2,
  name: 'ZZ-Cash',
  kind: 'wallet',
  balances: [{ currency: 'UAH', amountMinor: 5000 }],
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

  it('opens the Move tab from Move money', async () => {
    await open();
    const opener = TestBed.inject(AddOpener);
    button(root(), 'Move money').click();
    expect(opener.request()).toEqual({ tab: 'move' });
  });

  it('loads the numbers again after a record is saved elsewhere', async () => {
    await open();
    TestBed.inject(RecordsChanged).notify();
    await reloaded([BANK, { ...CASH, balances: [{ currency: 'UAH', amountMinor: 9900 }] }, OLD]);
    expect(text()).toContain('99.00 UAH');
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open();
    expectNoEnglish(root(), ['UAH', 'USD', 'ZZ-Bank', 'ZZ-Cash', 'ZZ-Old']);
  });
});
