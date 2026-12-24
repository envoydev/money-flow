import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withRouterConfig } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  CURRENCIES,
  aCategory,
  aLabel,
  aRecord,
  aSavingsLine,
  aStorage,
  aUser,
} from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import type { MoneyRecord } from '../../core/api/api-types';
import { Session } from '../../core/auth/session';
import { I18n } from '../../core/i18n/i18n';
import { RecordsChanged } from '../../core/records-changed';
import { TransactionPage } from './transaction-page';

@Component({ template: '' })
class Blank {}

const NAMES = {
  categories: [aCategory('ZZ-daily'), aCategory('ZZ-rent')],
  labels: [aLabel('ZZ-food')],
};
const STORAGES = [
  aStorage({ id: 1, name: 'ZZ-wallet' }),
  aStorage({ id: 2, name: 'ZZ-bank' }),
  aStorage({ id: 3, name: 'ZZ-closed', archived: true }),
];

const SAVINGS_URL = '/api/savings?period=2026-12-07';
const asksForSavings = (record: MoneyRecord): boolean =>
  record.direction === 'spend' && !record.fromSheet && record.moveId === null;

describe('TransactionPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const url = (): string => TestBed.inject(Router).url;
  const getOne = (path: string) =>
    http.expectOne((req) => req.method === 'GET' && req.urlWithParams === path);
  const button = (name: string): HTMLButtonElement | undefined =>
    Array.from(root().querySelectorAll('button')).find((b) => b.textContent.trim() === name);

  async function answer(path: string, body: unknown): Promise<void> {
    const request = await vi.waitFor(() => {
      TestBed.tick();
      return getOne(path);
    });
    request.flush(body as object);
  }

  async function fail(path: string): Promise<void> {
    const request = await vi.waitFor(() => {
      TestBed.tick();
      return getOne(path);
    });
    request.flush(null, { status: 500, statusText: 'Server Error' });
  }

  async function openWithFailedNames(record = RECORD): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/transactions/7');
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: STORAGES });
    await fail('/api/names');
    await answer('/api/records/7', record);
    await answer(SAVINGS_URL, { items: [] });
    await settle();
  }

  async function settle(): Promise<void> {
    await harness.fixture.whenStable();
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  async function openRecord(
    record = RECORD,
    id = 7,
    categories = NAMES.categories,
    savings = [aSavingsLine()],
  ): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/transactions/${id}`);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: STORAGES });
    await answer('/api/names', { ...NAMES, categories });
    await answer(`/api/records/${id}`, record);
    if (asksForSavings(record)) await answer(SAVINGS_URL, { items: savings });
    await settle();
  }

  async function openWithoutSavings(record: MoneyRecord): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/transactions/7');
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: STORAGES });
    await answer('/api/names', NAMES);
    await answer('/api/records/7', record);
  }

  function field<T extends HTMLInputElement | HTMLSelectElement>(id: string): T {
    const element = root().querySelector<T>(`#${id}`);
    if (!element) throw new Error(`no #${id}`);
    return element;
  }

  async function type(id: string, value: string): Promise<void> {
    const element = field(id);
    element.value = value;
    element.dispatchEvent(new Event('input'));
    element.dispatchEvent(new Event('change'));
    await settle();
  }

  async function submit(): Promise<void> {
    root()
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  const RECORD = aRecord({
    id: 7,
    category: 'ZZ-daily',
    labels: ['ZZ-food'],
    periodStart: '2026-11-16',
    occurredOn: '2026-11-20',
    currency: 'UAH',
    amountMinor: 1250,
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(
          [
            { path: 'transactions/:id', component: TransactionPage },
            { path: 'transactions', component: Blank },
          ],
          // As the app sets it: a page that does not load is not a rejection.
          withRouterConfig({ resolveNavigationPromiseOnError: true }),
        ),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(Session).signIn(aUser({ id: 7 }));
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
    vi.useRealTimers();
  });

  it('goes back to the list as it was filtered, and tells it the record was deleted', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/transactions?category=ZZ-daily&q=tyres');
    await harness.navigateByUrl('/transactions/7');
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: STORAGES });
    await answer('/api/names', NAMES);
    await answer('/api/records/7', RECORD);
    await answer(SAVINGS_URL, { items: [] });
    await settle();
    expect(root().querySelector('app-back-link a')?.getAttribute('href')).toBe(
      '/transactions?category=ZZ-daily&q=tyres',
    );

    button('Delete')?.click();
    await settle();
    button('Yes, delete')?.click();
    (await vi.waitFor(() => http.expectOne('/api/records/7'))).flush(null, {
      status: 204,
      statusText: 'No Content',
    });

    await vi.waitFor(() => expect(url()).toBe('/transactions?category=ZZ-daily&q=tyres'));
    expect(TestBed.inject(Location).getState()).toMatchObject({ notice: 'Transaction deleted.' });
  });

  it('goes back to the period of the record when it was opened from a bookmark', async () => {
    await openRecord();

    const back = root().querySelector<HTMLAnchorElement>('app-back-link a');
    expect(back?.getAttribute('href')).toBe('/transactions?period=2026-11-16');
    expect(back?.textContent.trim()).toBe('Back to Transactions');
    expect(back?.querySelector('svg')).not.toBeNull();
  });

  it('says not found for an id that is not a number', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/transactions/abc');
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: STORAGES });
    await answer('/api/names', NAMES);
    await settle();

    expect(root().querySelector('[role="alert"]')?.textContent).toContain('Transaction not found.');
  });

  it('says not found when the server answers 404 for a missing or foreign record', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/transactions/9');
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: STORAGES });
    await answer('/api/names', NAMES);
    const request = await vi.waitFor(() => {
      TestBed.tick();
      return getOne('/api/records/9');
    });
    request.flush(
      { error: { code: 'not_found', message: 'x' } },
      { status: 404, statusText: 'Not Found' },
    );
    await settle();

    expect(root().querySelector('[role="alert"]')?.textContent).toContain('Transaction not found.');
    expect(button('Try again')).toBeUndefined();
  });

  it('offers no form while the names fail, and saves the stored name after the retry', async () => {
    const record = { ...RECORD, category: 'daily' };
    await openWithFailedNames(record);

    expect(root().querySelector('form')).toBeNull();
    expect(button('Save')).toBeUndefined();
    expect(root().querySelector('app-load-failed')?.textContent).toContain(
      'This page could not be loaded.',
    );

    button('Try again')?.click();
    await answer('/api/names', { ...NAMES, categories: [aCategory('daily', 'sheet')] });
    await settle();
    expect(field<HTMLInputElement>('transaction-category').value).toBe('Everyday');
    await submit();

    const req = http.expectOne('/api/records/7');
    expect(req.request.body).toMatchObject({ category: 'daily' });
    req.flush(record);
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
  });

  it('speaks only Ukrainian in the failed state', async () => {
    TestBed.inject(I18n).setLang('uk');
    await openWithFailedNames();

    expect(root().querySelector('app-load-failed')?.textContent).toContain(
      'Не вдалося завантажити сторінку.',
    );
    expectNoEnglish(root(), []);
  });

  it('sends a category change with the same labels and the counted mark, and notifies', async () => {
    await openRecord();
    const changed = vi.spyOn(TestBed.inject(RecordsChanged), 'notify');

    await type('transaction-category', 'ZZ-rent');
    await submit();

    const req = http.expectOne('/api/records/7');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({
      category: 'ZZ-rent',
      labels: ['ZZ-food'],
      counted: true,
      cameBack: false,
    });
    req.flush({ ...RECORD, category: 'ZZ-rent' });

    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('shows the category by its page name and saves its stored name', async () => {
    await openRecord({ ...RECORD, category: 'pot:ZZ-Cafe' }, 7, [
      aCategory('daily', 'sheet'),
      aCategory('pot:ZZ-Cafe', 'pot'),
    ]);
    expect(field<HTMLInputElement>('transaction-category').value).toBe('ZZ-Cafe');

    await type('transaction-category', 'Everyday');
    await submit();
    const req = http.expectOne('/api/records/7');
    expect(req.request.body).toMatchObject({ category: 'daily' });
    req.flush(RECORD);
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
  });

  it('shows a withdraw with no minus and its kind', async () => {
    await openRecord({ ...RECORD, direction: 'transfer', amountMinor: -50000, currency: 'USD' });

    expect(root().querySelector('.amount')?.textContent.trim()).toBe('500.00 USD');
    expect(root().querySelector('.flow')?.textContent.trim()).toBe('Withdraw');
    expect(root().querySelector('.kind')?.textContent.trim()).toBe('Move');
    expect(root().textContent).not.toContain('-500');
    expect(field<HTMLInputElement>('transaction-amount').value).toBe('500.00');
  });

  it('sends a changed amount and day, and nothing else of the four', async () => {
    await openRecord();

    await type('transaction-amount', '20');
    await type('transaction-day', '2026-11-22');
    await submit();

    const req = http.expectOne('/api/records/7');
    expect(req.request.body).toEqual({
      category: 'ZZ-daily',
      labels: ['ZZ-food'],
      counted: true,
      cameBack: false,
      occurredOn: '2026-11-22',
      amountMinor: 2000,
    });
    req.flush({ ...RECORD, amountMinor: 2000 });
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
  });

  it('keeps the stored sign of a deposit-like record when its amount changes', async () => {
    await openRecord({ ...RECORD, direction: 'transfer', amountMinor: -50000, currency: 'USD' });

    await type('transaction-amount', '7');
    await submit();

    const req = http.expectOne('/api/records/7');
    expect(req.request.body).toMatchObject({ amountMinor: -700 });
    req.flush(RECORD);
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
  });

  it('sends the note and the account when they change', async () => {
    await openRecord();

    await type('transaction-note', 'ZZ-coffee');
    await type('transaction-account', '2');
    await submit();

    const req = http.expectOne('/api/records/7');
    expect(req.request.body).toMatchObject({ note: 'ZZ-coffee', storageId: 2 });
    req.flush(RECORD);
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
  });

  const places = (): string[] =>
    [...field<HTMLSelectElement>('transaction-account').options].map((o) => o.text.trim());

  async function sentAfter(change: () => Promise<void>): Promise<unknown> {
    await change();
    await submit();
    const req = http.expectOne((r) => r.method === 'PATCH');
    req.flush(RECORD);
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
    return req.request.body;
  }

  const UNCHANGED = { category: 'ZZ-daily', labels: ['ZZ-food'], counted: true, cameBack: false };
  const withSaving = [...NAMES.categories, aCategory('savings:ZZ', 'savings', null, 'ЗЗ-скарб')];

  it('sends the saving and clears the account when the place changes', async () => {
    await openRecord({ ...RECORD, storageId: 1 }, 7, withSaving);

    const body = await sentAfter(() => type('transaction-account', 'saving:savings:ZZ'));

    expect(body).toEqual({ ...UNCHANGED, saving: 'savings:ZZ', storageId: null });
  });

  it('sends the account and clears the saving when the place changes back', async () => {
    await openRecord({ ...RECORD, saving: 'savings:ZZ' }, 7, withSaving);
    expect(field('transaction-account').value).toBe('saving:savings:ZZ');

    const body = await sentAfter(() => type('transaction-account', '2'));

    expect(body).toEqual({ ...UNCHANGED, saving: null, storageId: 2 });
  });

  it('offers only the savings in the currency of the spend, and the one that paid it', async () => {
    await openRecord({ ...RECORD, saving: 'savings:ZZ-old' }, 7, withSaving, [
      aSavingsLine(),
      aSavingsLine({ category: 'savings:ZZ-usd', currency: 'USD' }),
      aSavingsLine({ category: 'savings:ZZ-empty', currency: null }),
      aSavingsLine({ category: 'pot:ZZ-cafe', kind: 'pot', savedMinor: null }),
    ]);

    expect(places()).toEqual(['No account', 'ZZ-wallet', 'ZZ-bank', 'ZZ', 'ZZ-old']);
  });

  it('keeps the savings on offer and what was typed when a later read of them fails', async () => {
    await openRecord(RECORD, 7, withSaving);
    await type('transaction-note', 'ZZ-typed');

    TestBed.inject(RecordsChanged).notify();
    await answer('/api/names', { ...NAMES, categories: withSaving });
    await fail(SAVINGS_URL);
    await settle();

    expect(field('transaction-note').value).toBe('ZZ-typed');
    expect(places()).toEqual(['No account', 'ZZ-wallet', 'ZZ-bank', 'ZZ']);
  });

  const placeLabel = (): string | undefined =>
    field('transaction-account')
      .closest('mat-form-field')
      ?.querySelector('mat-label')
      ?.textContent.trim();

  it('reads the savings of the period of a spend that is still to come', async () => {
    await openWithoutSavings({ ...RECORD, occurredOn: '2027-01-20', periodStart: '2027-01-16' });
    await answer('/api/savings?period=2027-01-16', { items: [aSavingsLine()] });
    await settle();

    expect(places()).toEqual(['No account', 'ZZ-wallet', 'ZZ-bank', 'ZZ']);
  });

  it('offers a saving that got its first money while the page was open', async () => {
    await openRecord(RECORD, 7, withSaving, []);

    TestBed.inject(RecordsChanged).notify();
    await answer('/api/names', { ...NAMES, categories: withSaving });
    await answer(SAVINGS_URL, { items: [aSavingsLine()] });
    await settle();

    expect(places()).toEqual(['No account', 'ZZ-wallet', 'ZZ-bank', 'ZZ']);
  });

  it('asks from where the money came once a saving can be the answer', async () => {
    await openRecord(RECORD, 7, withSaving);

    expect(placeLabel()).toBe('From where?');
  });

  it('offers no savings for an income', async () => {
    await openRecord({ ...RECORD, direction: 'income' }, 7, withSaving);

    expect(places()).toEqual(['No account', 'ZZ-wallet', 'ZZ-bank']);
    expect(placeLabel()).toBe('Account');
  });

  it('shows the title of a saving that is the category of a spend, in both languages', async () => {
    const paid = { ...RECORD, category: 'savings:ZZ', saving: 'savings:ZZ', fromSheet: true };
    await openRecord(paid, 7, withSaving);
    expect(field('transaction-category').value).toBe('ZZ');

    TestBed.inject(I18n).setLang('uk');
    await settle();
    expect(field('transaction-category').value).toBe('ЗЗ-скарб');
  });

  it('keeps that category when only the labels are saved', async () => {
    const paid = { ...RECORD, category: 'savings:ZZ', saving: 'savings:ZZ', fromSheet: true };
    await openRecord(paid, 7, withSaving);

    const body = await sentAfter(() => type('transaction-labels', 'ZZ-new'));

    expect(body).toEqual({ ...UNCHANGED, category: 'savings:ZZ', labels: ['ZZ-food', 'ZZ-new'] });
  });

  it('makes a new category of a typed title that only a saving has', async () => {
    await openRecord(RECORD, 7, withSaving);

    const body = await sentAfter(() => type('transaction-category', 'ZZ'));

    expect(body).toEqual({ ...UNCHANGED, category: 'ZZ' });
  });

  it('shows the saving that paid a locked sheet record', async () => {
    await openRecord({ ...RECORD, saving: 'savings:ZZ', fromSheet: true }, 7, withSaving);

    const facts = [...root().querySelectorAll('.facts dt, .facts dd')].map((fact) =>
      fact.textContent.trim(),
    );
    expect(facts.slice(-2)).toEqual(['From where?', 'ZZ']);
    expect(root().querySelector('#transaction-account')).toBeNull();
  });

  const FROM_SHEET = { ...RECORD, fromSheet: true, storageId: 1, storageGuessed: true };
  const accountHint = (): string | undefined => {
    const id = field('transaction-account').getAttribute('aria-describedby');
    return id === null ? undefined : root().querySelector(`#${id}`)?.textContent.trim();
  };

  it('lets the user name the account of a sheet record, a closed one too, but no saving', async () => {
    await openRecord(FROM_SHEET, 7, withSaving);
    expect(places()).toEqual(['No account', 'ZZ-wallet', 'ZZ-bank', 'ZZ-closed']);
    expect(root().querySelector('.edit')?.textContent).toContain('From where?');
    expect(root().querySelector('.facts')?.textContent).not.toContain('ZZ-wallet');
    expect(root().querySelector('.locked')?.textContent).not.toContain('account');

    const body = await sentAfter(() => type('transaction-account', '2'));

    expect(body).toEqual({ ...UNCHANGED, storageId: 2 });
  });

  it.each(['transfer', 'income'] as const)(
    'keeps the account of a sheet %s as a fact, for only a spend was paid from one',
    async (direction) => {
      await openRecord({ ...RECORD, fromSheet: true, direction });

      expect(root().querySelector('#transaction-account')).toBeNull();
      expect(root().querySelector('.facts')?.textContent).toContain('No account');
    },
  );

  it('clears the account of a sheet record', async () => {
    await openRecord(FROM_SHEET);

    const body = await sentAfter(() => type('transaction-account', ''));

    expect(body).toEqual({ ...UNCHANGED, storageId: null });
  });

  it('sends no account when only a label of a sheet record changes, so a guess stays one', async () => {
    await openRecord(FROM_SHEET);

    const body = await sentAfter(async () => {
      await type('transaction-labels', 'ZZ-new');
    });

    expect(body).toEqual({ ...UNCHANGED, labels: ['ZZ-food', 'ZZ-new'] });
  });

  it('says beside the field that the account is a guess, until another one is picked', async () => {
    await openRecord(FROM_SHEET);
    expect(accountHint()).toContain('Probably');

    await type('transaction-account', '2');
    expect(accountHint()).toBeUndefined();
  });

  it('calls a proven account no guess', async () => {
    await openRecord({ ...FROM_SHEET, storageGuessed: false });

    expect(accountHint()).toBeUndefined();
  });

  it('shows the failure and offers no form when the savings do not load', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/transactions/7');
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: STORAGES });
    await answer('/api/names', NAMES);
    await answer('/api/records/7', RECORD);
    await fail(SAVINGS_URL);
    await settle();
    expect(root().querySelector('form')).toBeNull();

    button('Try again')?.click();
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    expect(places()).toEqual(['No account', 'ZZ-wallet', 'ZZ-bank']);
  });

  it('names the savings in Ukrainian', async () => {
    TestBed.inject(I18n).setLang('uk');
    await openRecord({ ...RECORD, saving: 'savings:ZZ' }, 7, withSaving);

    expect(places()).toEqual(['Без рахунку', 'ZZ-wallet', 'ZZ-bank', 'ЗЗ-скарб']);
    expectNoEnglish(root(), ['ZZ-daily', 'ZZ-food', 'ZZ-wallet', 'ZZ-bank', 'UAH']);
  });

  it('refuses a wrong amount and sends nothing', async () => {
    await openRecord();

    await type('transaction-amount', '0');
    await submit();

    http.expectNone('/api/records/7');
    expect(root().querySelector('#transaction-amount-error')).not.toBeNull();
  });

  it('saves a record as not counted when its box is cleared', async () => {
    await openRecord();
    const box = field<HTMLInputElement>('transaction-counted-input');
    expect(box.checked).toBe(true);

    box.click();
    await settle();
    await submit();

    const req = http.expectOne('/api/records/7');
    expect(req.request.body).toMatchObject({ counted: false });
    req.flush({ ...RECORD, counted: false });
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
  });

  it('takes a record from a sheet out of the totals when its money came back', async () => {
    await openRecord({ ...RECORD, fromSheet: true });
    const box = field<HTMLInputElement>('transaction-came-back-input');
    expect(box.checked).toBe(false);

    expect(root().textContent).toContain("turn off 'Include in totals'");
    box.click();
    await settle();
    expect(root().querySelector('#transaction-counted')).toBeNull();
    expect(root().textContent).not.toContain("turn off 'Include in totals'");
    await submit();

    const req = http.expectOne('/api/records/7');
    expect(req.request.body).toMatchObject({ counted: false, cameBack: true });
    req.flush({ ...RECORD, counted: false, cameBack: true });
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
  });

  it('counts a record again when its came back box is cleared', async () => {
    await openRecord({ ...RECORD, counted: false, cameBack: true });
    expect(root().querySelector('#transaction-counted')).toBeNull();

    field<HTMLInputElement>('transaction-came-back-input').click();
    await settle();
    expect(field<HTMLInputElement>('transaction-counted-input').checked).toBe(true);
    await submit();

    const req = http.expectOne('/api/records/7');
    expect(req.request.body).toMatchObject({ counted: true, cameBack: false });
    req.flush(RECORD);
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
  });

  it('starts with a clear box for a record that is not counted', async () => {
    await openRecord({ ...RECORD, counted: false });

    expect(field<HTMLInputElement>('transaction-counted-input').checked).toBe(false);
  });

  it('shows one side of a move as plain text with the reason, and no amount field', async () => {
    await openRecord({ ...RECORD, direction: 'transfer', moveId: 3 });

    expect(root().querySelector('#transaction-amount')).toBeNull();
    expect(root().querySelector('#transaction-day')).toBeNull();
    expect(root().querySelector('.locked')?.textContent).toContain('one side of a move');
    expect(root().textContent).toContain('This changes both sides of the move.');
    expect(root().querySelector('#transaction-came-back')).toBeNull();
    expect(root().querySelector('#transaction-account')).toBeNull();
    expect(root().querySelector('.facts')?.textContent).toContain('No account');
  });

  it('shows a record from a sheet as plain text and still saves its category', async () => {
    await openRecord({ ...RECORD, fromSheet: true });

    expect(root().querySelector('#transaction-amount')).toBeNull();
    expect(root().querySelector('.locked')?.textContent).toContain('comes from a sheet');
    expect(root().querySelector('#transaction-category')).not.toBeNull();

    await submit();
    const again = http.expectOne('/api/records/7');
    expect(again.request.body).toEqual({
      category: 'ZZ-daily',
      labels: ['ZZ-food'],
      counted: true,
      cameBack: false,
    });
    again.flush(RECORD);
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
  });

  it('offers no Delete for a record from a sheet and says how to leave it out', async () => {
    await openRecord({ ...RECORD, fromSheet: true });

    expect(button('Delete')).toBeUndefined();
    expect(root().querySelector('.delete')?.textContent.trim()).toBe(
      "A transaction from a sheet cannot be deleted here. To leave it out of the totals, turn off 'Include in totals' and save.",
    );
    expect(root().querySelector('#transaction-counted')?.textContent).toContain(
      'Include in totals',
    );
  });

  it('explains in Ukrainian why a record from a sheet has no Delete', async () => {
    TestBed.inject(I18n).setLang('uk');
    await openRecord({ ...RECORD, fromSheet: true, storageId: 1, storageGuessed: true });

    expect(root().textContent).toContain('Ймовірно');
    expect(root().querySelector('.locked')?.textContent).not.toContain('рахунок');
    expect(button('Видалити')).toBeUndefined();
    expect(root().querySelector('.delete')?.textContent).toContain('«Враховувати в підсумках»');
    expectNoEnglish(root(), ['ZZ-daily', 'ZZ-food', 'ZZ-wallet', 'ZZ-bank', 'ZZ-closed', 'UAH']);
  });

  it('deletes after the confirm, notifies and opens the list', async () => {
    await openRecord();
    const changed = vi.spyOn(TestBed.inject(RecordsChanged), 'notify');

    button('Delete')?.click();
    await settle();
    expect(root().textContent).toContain('Delete this transaction?');
    button('Yes, delete')?.click();
    await settle();

    const req = http.expectOne('/api/records/7');
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: 'No Content' });

    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
    expect(changed).toHaveBeenCalledTimes(1);
  });

  async function sendDelete() {
    button('Delete')?.click();
    await settle();
    button('Yes, delete')?.click();
    return vi.waitFor(() => http.expectOne({ method: 'DELETE', url: '/api/records/7' }));
  }

  async function sendSave() {
    root()
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    return vi.waitFor(() => http.expectOne({ method: 'PATCH', url: '/api/records/7' }));
  }

  const lost = (): ProgressEvent => new ProgressEvent('error');
  const changes = (): number => TestBed.inject(RecordsChanged).count();
  const sent = () => new Promise((resolve) => setTimeout(resolve, 0));

  it.each([
    ['save', sendSave],
    ['delete', sendDelete],
  ])('keeps the user on the page they left for while the %s runs', async (_, send) => {
    await openRecord();
    const request = await send();
    await harness.navigateByUrl('/transactions?q=tea');

    request.flush(RECORD);
    await sent();

    expect(url()).toBe('/transactions?q=tea');
    expect(changes()).toBe(1);
  });

  it('tells the other pages when a save answer is lost after the page was left', async () => {
    await openRecord();
    const request = await sendSave();
    await harness.navigateByUrl('/transactions?q=tea');

    request.error(lost());
    await sent();

    expect(changes()).toBe(1);
  });

  async function loseSaveAnswer(): Promise<void> {
    (await sendSave()).error(lost());
  }

  const alert = (): string => root().querySelector('[role="alert"]')?.textContent ?? '';

  it('compares a later save with the record read again after a lost save answer', async () => {
    await openRecord();
    await type('transaction-amount', '20');
    await loseSaveAnswer();
    await answer('/api/records/7', { ...RECORD, amountMinor: 2000 });
    await answer('/api/names', NAMES);
    await answer(SAVINGS_URL, { items: [] });
    await settle();
    expect(alert()).not.toBe('');

    await type('transaction-amount', '12.50');
    const request = await sendSave();

    expect(request.request.body).toMatchObject({ amountMinor: 1250 });
    request.flush(RECORD);
    await sent();
  });

  it('shows no save error when the list does not load after a save', async () => {
    await openRecord();
    const router = TestBed.inject(Router);
    const loadList = () => Promise.reject(new TypeError('Failed to fetch'));
    router.resetConfig([
      { path: 'transactions/:id', component: TransactionPage },
      { path: 'transactions', loadComponent: loadList },
    ]);

    (await sendSave()).flush(RECORD);
    await sent();
    // The page stays, so it hears of its own write and reads the names again.
    await answer('/api/names', NAMES);
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    expect(alert()).toBe('');
    expect(changes()).toBe(1);
  });

  it('compares the next save with the saved record when the list did not load', async () => {
    await openRecord();
    TestBed.inject(Router).resetConfig([
      { path: 'transactions/:id', component: TransactionPage },
      { path: 'transactions', loadComponent: () => Promise.reject(new TypeError('no file')) },
    ]);
    await type('transaction-amount', '20');
    (await sendSave()).flush({ ...RECORD, amountMinor: 2000 });
    await sent();
    await answer('/api/names', NAMES);
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    await type('transaction-amount', '12.50');
    const request = await sendSave();

    expect(request.request.body).toMatchObject({ amountMinor: 1250 });
    request.flush(RECORD);
    await sent();
    await answer('/api/names', NAMES);
    await answer(SAVINGS_URL, { items: [] });
  });

  it('keeps what was typed when the lost save did not happen', async () => {
    await openRecord();
    await type('transaction-amount', '20');
    await type('transaction-note', 'ZZ-note');
    await loseSaveAnswer();
    await answer('/api/records/7', { ...RECORD });
    await answer('/api/names', NAMES);
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    expect(field('transaction-amount').value).toBe('20');
    expect(field('transaction-note').value).toBe('ZZ-note');
    const request = await sendSave();
    expect(request.request.body).toMatchObject({ amountMinor: 2000, note: 'ZZ-note' });
    request.flush(RECORD);
    await sent();
  });

  it('takes the fresh value into a field the user did not touch, and does not send it', async () => {
    await openRecord();
    await type('transaction-amount', '20');
    await loseSaveAnswer();
    await answer('/api/records/7', { ...RECORD, note: 'ZZ-elsewhere' });
    await answer('/api/names', NAMES);
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    expect(field('transaction-note').value).toBe('ZZ-elsewhere');
    const request = await sendSave();
    expect(request.request.body).not.toHaveProperty('note');
    request.flush(RECORD);
    await sent();
  });

  it('keeps the form and the error when the read after a lost save fails too', async () => {
    await openRecord();
    await type('transaction-amount', '20');
    await loseSaveAnswer();
    await fail('/api/records/7');
    await answer('/api/names', NAMES);
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    expect(alert()).not.toBe('');
    expect(field('transaction-amount').value).toBe('20');
    expect(button('Save')?.getAttribute('aria-disabled')).not.toBe('true');
  });

  it('keeps the confirm buttons focusable while deleting, and a second press does nothing', async () => {
    await openRecord();
    const request = await sendDelete();
    await settle();
    const confirm = button('Yes, delete')!;
    const cancel = button('Cancel')!;
    expect([confirm.disabled, cancel.disabled]).toEqual([false, false]);
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    expect(cancel.getAttribute('aria-disabled')).toBe('true');

    confirm.click();
    cancel.click();
    await settle();

    expect(button('Yes, delete')).toBeDefined();
    http.expectNone('/api/records/7');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
  });

  it('gives the focus back to Delete after a failed delete', async () => {
    await openRecord();
    (await sendDelete()).flush(null, { status: 500, statusText: 'Server Error' });

    await vi.waitFor(() => {
      harness.fixture.detectChanges();
      expect(button('Delete')).toBeDefined();
      expect(document.activeElement).toBe(button('Delete'));
    });
  });

  it('counts a lost delete as done when the record is gone', async () => {
    await openRecord();
    const request = await sendDelete();

    request.error(lost());
    const read = await vi.waitFor(() => getOne('/api/records/7'));
    read.flush(
      { error: { code: 'not_found', message: 'No such record.', reason: 'record_missing' } },
      { status: 404, statusText: 'Not Found' },
    );

    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
    expect(TestBed.inject(Location).getState()).toMatchObject({ notice: 'Transaction deleted.' });
    expect(changes()).toBe(1);
  });

  it('stays on the record when a lost delete did not happen', async () => {
    await openRecord();
    const request = await sendDelete();

    request.error(lost());
    await answer('/api/records/7', RECORD);
    await answer('/api/names', NAMES);
    await answer(SAVINGS_URL, { items: [] });

    await vi.waitFor(() => {
      harness.fixture.detectChanges();
      expect(root().querySelector('[role="alert"]')).not.toBeNull();
    });
    expect(url()).toBe('/transactions/7');
    expect(changes()).toBe(1);
  });

  it.each([
    ['/transactions?category=ZZ-daily&month=2026-11', '?category=ZZ-daily&period=2026-12-16'],
    ['/transactions?q=tyres&period=2026-11-16', '?q=tyres&period=2026-12-16'],
    ['/transactions?q=tyres', '?q=tyres'],
  ])('goes back from %s to where the moved record shows', async (from, query) => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(from);
    await harness.navigateByUrl('/transactions/7');
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: STORAGES });
    await answer('/api/names', NAMES);
    await answer('/api/records/7', RECORD);
    await answer(SAVINGS_URL, { items: [] });
    await settle();
    const request = await sendSave();

    request.flush({ ...RECORD, periodStart: '2026-12-16' });

    await vi.waitFor(() => expect(url()).toBe(`/transactions${query}`));
  });

  it('sends nothing on Cancel and gives the focus back to Delete', async () => {
    await openRecord();

    button('Delete')?.click();
    await settle();
    button('Cancel')?.click();
    await settle();

    await vi.waitFor(() => expect(document.activeElement).toBe(button('Delete')));
    http.expectNone('/api/records/7');
  });

  it('makes text left in the label box a label before the save', async () => {
    await openRecord();
    await type('transaction-labels', 'ZZ-trip');

    await submit();

    const request = http.expectOne('/api/records/7');
    expect(request.request.body.labels).toEqual(['ZZ-food', 'ZZ-trip']);
    request.flush(RECORD);
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
  });

  it('does not save a label that cannot be one, and focuses the box', async () => {
    await openRecord();
    await type('transaction-labels', 'z'.repeat(61));

    await submit();

    http.expectNone('/api/records/7');
    expect(root().querySelector('[role="alert"]')?.textContent).toContain('60');
    await vi.waitFor(() => expect(document.activeElement).toBe(field('transaction-labels')));
  });

  it('ties the delete question to the button that takes the focus', async () => {
    await openRecord();

    button('Delete')?.click();
    await settle();

    const id = button('Yes, delete')?.getAttribute('aria-describedby');
    expect(root().querySelector(`#${id}`)?.textContent).toContain('Delete this transaction?');
  });

  it('names both sides when the record is a move leg', async () => {
    await openRecord({ ...RECORD, direction: 'transfer', moveId: 3 });

    button('Delete')?.click();
    await settle();

    expect(root().textContent).toContain('Delete this move (both sides)?');
  });

  it('speaks only Ukrainian in uk mode, the delete confirm included', async () => {
    TestBed.inject(I18n).setLang('uk');
    await openRecord(RECORD, 7, NAMES.categories, []);

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Операція');
    expectNoEnglish(root(), ['ZZ-daily', 'ZZ-food', 'ZZ-wallet', 'ZZ-bank', 'UAH']);
    button('Видалити')?.click();
    await settle();
    expect(root().textContent).toContain('Видалити цю операцію?');
    expectNoEnglish(root(), ['ZZ-daily', 'ZZ-food', 'ZZ-wallet', 'ZZ-bank', 'UAH']);
  });

  const missing = { error: { code: 'not_found', message: 'm', reason: 'record_missing' } };
  const notFound = { status: 404, statusText: 'Not Found' };

  async function expectDeleted(): Promise<void> {
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
    expect(TestBed.inject(Location).getState()).toMatchObject({ notice: 'Transaction deleted.' });
  }

  it('counts a delete of a record that is gone already as done', async () => {
    await openRecord();
    (await sendDelete()).flush(missing, notFound);

    await expectDeleted();
  });

  it('counts a second Delete as done after a lost delete and a lost read', async () => {
    await openRecord();
    (await sendDelete()).error(lost());
    (await vi.waitFor(() => getOne('/api/records/7'))).error(lost());
    await answer('/api/names', NAMES);
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    (await sendDelete()).flush(missing, notFound);

    await expectDeleted();
  });

  it('shows the Ukrainian names of a record and saves the stored ones', async () => {
    TestBed.inject(I18n).setLang('uk');
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/transactions/7');
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: STORAGES });
    await answer('/api/names', {
      categories: [
        aCategory('ZZ-daily', 'custom', null, 'ЗЗ-щодня'),
        aCategory('ZZ-rent', 'custom', null, 'ЗЗ-оренда'),
        aCategory('ZZ-bus', 'custom', null, 'ЗЗ'),
        aCategory('ZZ-bike', 'custom', null, 'ЗЗ'),
      ],
      labels: [aLabel('ZZ-food', 'ЗЗ-їжа')],
    });
    await answer('/api/records/7', RECORD);
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    expect(field('transaction-category').value).toBe('ЗЗ-щодня');
    expect(root().querySelector('app-labels-field .chip span')?.textContent).toBe('ЗЗ-їжа');
    await type('transaction-category', 'ЗЗ');
    await submit();
    http.expectNone((req) => req.method === 'PATCH');
    expect(root().textContent).toContain('Цю назву мають кілька категорій');

    await type('transaction-category', 'ЗЗ-оренда');
    await submit();

    const patch = http.expectOne((req) => req.method === 'PATCH');
    expect(patch.request.body).toMatchObject({ category: 'ZZ-rent', labels: ['ZZ-food'] });
    patch.flush(null, { status: 500, statusText: 'Server Error' });
  });

  it('keeps what was typed when the names are read again', async () => {
    await openRecord();
    await type('transaction-note', 'ZZ-typed');
    await type('transaction-category', 'ZZ-new category');
    TestBed.inject(RecordsChanged).notify();

    await answer('/api/names', {
      ...NAMES,
      categories: [...NAMES.categories, aCategory('ZZ-other')],
    });
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    expect(field('transaction-note').value).toBe('ZZ-typed');
    expect(field('transaction-category').value).toBe('ZZ-new category');
  });

  it('keeps the form and what was typed when a new read of the names fails', async () => {
    await openRecord();
    await type('transaction-note', 'ZZ-typed');
    TestBed.inject(RecordsChanged).notify();

    await fail('/api/names');
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    expect(field('transaction-note').value).toBe('ZZ-typed');
    expect(root().querySelector('app-load-failed')).toBeNull();
  });

  it('shows an untouched category in the language picked later', async () => {
    await openRecord(aRecord({ ...RECORD, category: 'daily' }), 7, [aCategory('daily', 'sheet')]);
    expect(field('transaction-category').value).toBe('Everyday');

    TestBed.inject(I18n).setLang('uk');
    await settle();

    expect(field('transaction-category').value).toBe('Щоденні витрати');
  });
});
