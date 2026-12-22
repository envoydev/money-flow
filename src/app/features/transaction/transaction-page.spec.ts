import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CURRENCIES, aRecord, aStorage, aUser } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { Session } from '../../core/auth/session';
import { I18n } from '../../core/i18n/i18n';
import { RecordsChanged } from '../../core/records-changed';
import { TransactionPage } from './transaction-page';

@Component({ template: '' })
class Blank {}

const NAMES = { blocks: ['ZZ-daily', 'ZZ-rent'], labels: ['ZZ-food'] };
const STORAGES = [aStorage({ id: 1, name: 'ZZ-wallet' }), aStorage({ id: 2, name: 'ZZ-bank' })];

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

  async function settle(): Promise<void> {
    await harness.fixture.whenStable();
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  async function openRecord(record = RECORD, id = 7, blocks = NAMES.blocks): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/transactions/${id}`);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: STORAGES });
    await answer('/api/names', { ...NAMES, blocks });
    await answer(`/api/records/${id}`, record);
    await settle();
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
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'transactions/:id', component: TransactionPage },
          { path: 'transactions', component: Blank },
        ]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(Session).signIn(aUser({ id: 7 }));
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('goes back to the list as it was filtered, and tells it the record was deleted', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/transactions?category=ZZ-daily&q=tyres');
    await harness.navigateByUrl('/transactions/7');
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: STORAGES });
    await answer('/api/names', NAMES);
    await answer('/api/records/7', RECORD);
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
  });

  it('sends a category change with the same labels and the counted mark, and notifies', async () => {
    await openRecord();
    const changed = vi.spyOn(TestBed.inject(RecordsChanged), 'notify');

    await type('transaction-category', 'ZZ-rent');
    await submit();

    const req = http.expectOne('/api/records/7');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ category: 'ZZ-rent', labels: ['ZZ-food'], counted: true });
    req.flush({ ...RECORD, category: 'ZZ-rent' });

    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('shows the category by its page name and saves its stored name', async () => {
    await openRecord({ ...RECORD, category: 'pot:ZZ-Cafe' }, 7, ['daily', 'pot:ZZ-Cafe']);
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
    expect(req.request.body).toMatchObject({ label: 'ZZ-coffee', storageId: 2 });
    req.flush(RECORD);
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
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
    });
    again.flush(RECORD);
    await vi.waitFor(() => expect(url()).toBe('/transactions?period=2026-11-16'));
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

  it('sends nothing on Cancel and gives the focus back to Delete', async () => {
    await openRecord();

    button('Delete')?.click();
    await settle();
    button('Cancel')?.click();
    await settle();

    await vi.waitFor(() => expect(document.activeElement).toBe(button('Delete')));
    http.expectNone('/api/records/7');
  });

  it('names both sides when the record is a move leg', async () => {
    await openRecord({ ...RECORD, direction: 'transfer', moveId: 3 });

    button('Delete')?.click();
    await settle();

    expect(root().textContent).toContain('Delete this move (both sides)?');
  });

  it('speaks only Ukrainian in uk mode, the delete confirm included', async () => {
    TestBed.inject(I18n).setLang('uk');
    await openRecord();

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Операція');
    expectNoEnglish(root(), ['ZZ-daily', 'ZZ-food', 'ZZ-wallet', 'ZZ-bank', 'UAH']);
    button('Видалити')?.click();
    await settle();
    expect(root().textContent).toContain('Видалити цю операцію?');
    expectNoEnglish(root(), ['ZZ-daily', 'ZZ-food', 'ZZ-wallet', 'ZZ-bank', 'UAH']);
  });
});
