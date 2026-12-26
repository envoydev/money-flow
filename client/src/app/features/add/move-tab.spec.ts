import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CURRENCIES, aCategory, aRecord, aBalance, aStorage } from '../../../testing/api-fixtures';
import { knowNames } from '../../../testing/known-names';
import { expectNoEnglish } from '../../../testing/no-english';
import { AddRequest } from '../../core/add-opener';
import type { MoneyRecord, Storage } from '../../core/api/api-types';
import { I18n } from '../../core/i18n/i18n';
import { RecordsChanged } from '../../core/records-changed';
import { MoveTab } from './move-tab';

const BANK = aStorage({
  id: 1,
  name: 'ZZ-bank',
  balances: [
    aBalance({ currency: 'USD', amountMinor: 50000 }),
    aBalance({ currency: 'UAH', amountMinor: 900000 }),
  ],
});
const VAULT = aStorage({
  id: 2,
  name: 'ZZ-vault',
  balances: [aBalance({ currency: 'UAH', amountMinor: 10000 })],
});
const balance = (currency: string) => aBalance({ currency, amountMinor: 100_000 });
const CATEGORIES = [
  aCategory('daily', 'sheet'),
  aCategory('savings:Bank savings', 'savings'),
  aCategory('savings:Vault', 'savings'),
  aCategory('pot:Cafe', 'pot'),
];

describe('MoveTab', () => {
  let fixture: ComponentFixture<MoveTab>;
  let httpMock: HttpTestingController;
  let host: HTMLElement;
  let saved: MoneyRecord[];

  async function create(
    request: Partial<AddRequest> = {},
    accounts: Storage[] = [BANK, VAULT],
    categories = CATEGORIES,
    startDay = '2026-03-14',
  ) {
    fixture = TestBed.createComponent(MoveTab);
    fixture.componentRef.setInput('request', { tab: 'move', ...request });
    fixture.componentRef.setInput('accounts', accounts);
    fixture.componentRef.setInput('currencies', CURRENCIES);
    fixture.componentRef.setInput('categories', categories);
    fixture.componentRef.setInput('startDay', startDay);
    saved = [];
    fixture.componentInstance.saved.subscribe((record) => saved.push(record));
    host = fixture.nativeElement;
    document.body.appendChild(host);
    await tick();
  }

  async function tick() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function byId<T extends HTMLElement>(id: string): T {
    const found = host.querySelector<T>(`#${id}`);
    if (!found) throw new Error(`no element #${id}`);
    return found;
  }

  async function type(id: string, value: string) {
    const element = byId<HTMLInputElement | HTMLSelectElement>(id);
    element.value = value;
    element.dispatchEvent(new Event('input'));
    element.dispatchEvent(new Event('change'));
    await tick();
  }

  async function pick(text: string) {
    const button = Array.from(host.querySelectorAll('button')).find(
      (candidate) => candidate.textContent.trim() === text,
    );
    if (!button) throw new Error(`no ${text} button`);
    button.click();
    await tick();
  }

  async function submit() {
    const form = host.querySelector('form');
    if (!form) throw new Error('no form');
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 14, 9, 0));
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    host.remove();
    httpMock.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('tells two savings with one Ukrainian name apart', async () => {
    const categories = [
      aCategory('savings:ZZ-a', 'savings', null, 'ЗЗ'),
      aCategory('savings:ZZ-b', 'savings', null, 'ЗЗ'),
      aCategory('savings:ZZ-c', 'savings', null, 'ЗЗ-інше'),
    ];
    await knowNames({ categories });
    TestBed.inject(I18n).setLang('uk');
    await create({ saving: 'savings:ZZ-b' }, [BANK, VAULT], categories);

    const options = [...byId<HTMLSelectElement>('move-saving').options];
    expect(options.map(({ value }) => value)).toEqual(categories.map(({ name }) => name));
    expect(new Set(options.map(({ text }) => text)).size).toBe(3);
    expect(options[1]?.text).toContain('ЗЗ (ZZ-b)');
    expect(options[2]?.text).toBe('ЗЗ-інше');
  });

  it('sends both sides of 100 USD to 4,150 UAH to /api/moves', async () => {
    await create();
    await type('move-from-account', '1');
    await type('move-from-currency', 'USD');
    await type('move-from-amount', '100');
    await type('move-to-account', '2');
    await type('move-to-currency', 'UAH');
    await type('move-to-amount', '4150');
    await submit();

    const req = httpMock.expectOne('/api/moves');
    expect(req.request.body).toEqual({
      occurredOn: '2026-03-14',
      from: { storageId: 1, amountMinor: 10000, currency: 'USD' },
      to: { storageId: 2, amountMinor: 415000, currency: 'UAH' },
    });
    const first = aRecord({ id: 5 });
    req.flush(
      { id: 9, records: [first, aRecord({ id: 6 })] },
      { status: 201, statusText: 'Created' },
    );
    await vi.waitFor(() => expect(saved).toEqual([first]));
  });

  it('starts a move on the day the form gives it, not on today', async () => {
    await create({ period: '2026-01-16' }, undefined, undefined, '2026-01-16');
    await type('move-from-amount', '1');
    await submit();

    const post = httpMock.expectOne('/api/moves');
    expect(post.request.body).toMatchObject({ occurredOn: '2026-01-16' });
    post.flush(null, { status: 500, statusText: 'Server Error' });
    await tick();
  });

  it('keeps a typed date when the day it was given changes', async () => {
    await create();
    await type('move-date', '2026-03-01');

    fixture.componentRef.setInput('startDay', '2026-03-15');
    await tick();

    expect(byId<HTMLInputElement>('move-date').value).toBe('2026-03-01');
  });

  it('takes the currency the target account holds and asks what arrives', async () => {
    const card = aStorage({ id: 3, name: 'ZZ-card', balances: [balance('UAH')] });
    const dollars = aStorage({ id: 4, name: 'ZZ-dollars', balances: [balance('USD')] });
    const wallet = aStorage({ id: 5, name: 'ZZ-wallet', balances: [balance('UAH')] });
    await create({}, [card, wallet, dollars]);
    await type('move-from-amount', '4150');
    expect(byId<HTMLSelectElement>('move-to-currency').value).toBe('UAH');

    await type('move-to-account', '4');
    await submit();

    expect(byId<HTMLSelectElement>('move-to-currency').value).toBe('USD');
    expect(byId('move-to-amount').closest('details')).toBeNull();
    expect(byId('move-to-amount-error').textContent).toContain('arrives');
    httpMock.expectNone('/api/moves');
  });

  it('drops the arriving amount when both sides use one currency again', async () => {
    await create();
    await type('move-from-amount', '50');
    await type('move-from-currency', 'UAH');
    await type('move-to-currency', 'USD');
    await type('move-to-amount', '2');
    await type('move-to-currency', 'UAH');
    await submit();

    const req = httpMock.expectOne('/api/moves');
    expect(req.request.body).toMatchObject({ to: { amountMinor: 5000, currency: 'UAH' } });
    req.flush({ id: 1, records: [aRecord(), aRecord()] }, { status: 201, statusText: 'Created' });
  });

  it('tells the page a record changed after a move', async () => {
    await create();
    const before = TestBed.inject(RecordsChanged).count();
    await type('move-from-amount', '5');
    await submit();
    httpMock
      .expectOne('/api/moves')
      .flush({ id: 1, records: [aRecord(), aRecord()] }, { status: 201, statusText: 'Created' });
    await vi.waitFor(() => expect(TestBed.inject(RecordsChanged).count()).toBe(before + 1));
  });

  it('moves the same amount when one currency is used and no arriving amount is typed', async () => {
    await create();
    await type('move-from-currency', 'UAH');
    await type('move-to-currency', 'UAH');
    await type('move-from-amount', '50');
    await submit();

    const req = httpMock.expectOne('/api/moves');
    expect(req.request.body).toMatchObject({
      from: { amountMinor: 5000, currency: 'UAH' },
      to: { amountMinor: 5000, currency: 'UAH' },
    });
    req.flush({ id: 1, records: [aRecord(), aRecord()] }, { status: 201, statusText: 'Created' });
  });

  it('asks the amount first and keeps the date and the currencies under More options', async () => {
    await create();
    const fields = [...host.querySelectorAll('form input, form select')].map((field) => field.id);
    expect(fields.slice(0, 3)).toEqual([
      'move-from-amount',
      'move-from-account',
      'move-to-account',
    ]);
    const more = host.querySelector('details');
    expect(more?.open).toBe(false);
    expect(more?.querySelector('#move-date')).not.toBeNull();
    expect(more?.querySelector('#move-to-amount')).not.toBeNull();

    await type('move-to-currency', 'EUR');
    expect(more?.querySelector('#move-to-amount')).toBeNull();
    expect(host.querySelector('#move-to-amount')).not.toBeNull();
  });

  it('shows no error for an empty amount before Save', async () => {
    await create();
    byId('move-from-amount').dispatchEvent(new Event('blur'));
    await tick();
    expect(host.querySelector('.field-error')).toBeNull();

    await submit();
    expect(host.querySelector('#move-from-amount-error')).not.toBeNull();
  });

  it('checks each amount against its own currency', async () => {
    await create();
    await type('move-from-currency', 'UAH');
    await type('move-from-amount', '100');
    await type('move-to-currency', 'JPY');
    await type('move-to-amount', '1.5');
    await submit();

    expect(host.textContent).toContain('This currency has no decimals - enter a whole number.');
    httpMock.expectNone('/api/moves');
  });

  it('moves focus to the first amount after an empty submit', async () => {
    await create();
    await submit();

    await vi.waitFor(() => expect(document.activeElement).toBe(byId('move-from-amount')));
    httpMock.expectNone('/api/moves');
  });

  it('keeps the input, says Connection lost and tells the pages to read again on a network error', async () => {
    await create();
    const before = TestBed.inject(RecordsChanged).count();
    await type('move-from-amount', '5');
    await submit();
    httpMock.expectOne('/api/moves').error(new ProgressEvent('error'), { status: 0 });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('Connection lost');
    });

    expect(byId<HTMLInputElement>('move-from-amount').value).toBe('5');
    expect(TestBed.inject(RecordsChanged).count()).toBe(before + 1);
  });

  it('shows the full name of a long account under its field', async () => {
    const long = aStorage({ id: 7, name: 'ZZ-a savings account with a long name' });
    await create({}, [long, VAULT]);

    expect(host.querySelector('#move-from-account-name')?.textContent).toContain('long name');
  });

  it('refuses the same account and currency on both sides in words and sends nothing', async () => {
    await create();
    await type('move-from-account', '2');
    await type('move-to-account', '2');
    await type('move-from-amount', '50');
    await submit();

    expect(host.textContent).toContain('Pick another account or another currency.');
    httpMock.expectNone('/api/moves');
  });

  it('asks for the arriving amount when the currencies differ', async () => {
    await create();
    await type('move-from-currency', 'USD');
    await type('move-to-currency', 'UAH');
    await type('move-from-amount', '10');
    await submit();

    expect(host.textContent).toContain('Enter the amount that arrives.');
    httpMock.expectNone('/api/moves');
  });

  it('puts 3,000 into Bank savings as one positive transfer on the chosen account', async () => {
    await create({ saving: 'savings:Bank savings', account: 1 });
    expect(byId<HTMLSelectElement>('move-saving').value).toBe('savings:Bank savings');
    await type('move-amount', '3000');
    await submit();

    const req = httpMock.expectOne('/api/records');
    expect(req.request.body).toEqual({
      occurredOn: '2026-03-14',
      amountMinor: 300000,
      currency: 'UAH',
      direction: 'transfer',
      category: 'savings:Bank savings',
      storageId: 1,
    });
    const record = aRecord({ id: 8, direction: 'transfer' });
    req.flush(record, { status: 201, statusText: 'Created' });
    await vi.waitFor(() => expect(saved).toEqual([record]));
  });

  it('takes 3,000 out of Bank savings as one negative transfer', async () => {
    await create({ saving: 'savings:Bank savings', takeOut: true, account: 1 });
    await type('move-currency', 'USD');
    await type('move-amount', '3000');
    await submit();

    const req = httpMock.expectOne('/api/records');
    expect(req.request.body).toMatchObject({
      amountMinor: -300000,
      currency: 'USD',
      direction: 'transfer',
      category: 'savings:Bank savings',
      storageId: 1,
    });
    req.flush(aRecord(), { status: 201, statusText: 'Created' });
  });

  it('offers a category as a saving by its kind, not its name', async () => {
    await create(
      { saving: 'ZZ-Bank' },
      [BANK],
      [
        aCategory('savings:ZZ-Cafe', 'pot'),
        aCategory('ZZ-Bank', 'savings'),
        aCategory('ZZ-Car', 'savings'),
      ],
    );

    const options = [...byId('move-saving').querySelectorAll('option')];
    expect(options.map((option) => option.value)).toEqual(['ZZ-Bank', 'ZZ-Car']);
  });

  it('saves a savings move with no account when none exists yet', async () => {
    await create({ saving: 'savings:Vault' }, []);
    await type('move-amount', '40');
    await submit();

    const req = httpMock.expectOne('/api/records');
    expect(req.request.body).not.toHaveProperty('storageId');
    expect(req.request.body).toMatchObject({ amountMinor: 4000, category: 'savings:Vault' });
    req.flush(aRecord(), { status: 201, statusText: 'Created' });
  });

  it('starts the currency on one the chosen account holds', async () => {
    await create({ saving: 'savings:Vault', account: 2 });
    expect(byId<HTMLSelectElement>('move-currency').value).toBe('UAH');
  });

  it('starts in the currency of the saving it was opened from', async () => {
    await create({ saving: 'savings:Vault', currency: 'USD', account: 2 });
    await type('move-amount', '100');
    await submit();

    const req = httpMock.expectOne('/api/records');
    expect(req.request.body).toMatchObject({ amountMinor: 10000, currency: 'USD' });
    req.flush(aRecord(), { status: 201, statusText: 'Created' });
  });

  it('keeps the currency of the saving when an account without it is chosen', async () => {
    await create({ saving: 'savings:Vault', currency: 'USD', takeOut: true });
    await type('move-account', '2');

    expect(byId<HTMLSelectElement>('move-currency').value).toBe('USD');
  });

  it('starts another saving on a currency the chosen account holds', async () => {
    await create({ saving: 'savings:Vault', currency: 'USD' });
    await type('move-saving', 'savings:Bank savings');
    await type('move-account', '2');

    expect(byId<HTMLSelectElement>('move-currency').value).toBe('UAH');
  });

  const chosen = (id: string) => byId<HTMLSelectElement>(id).value;

  it('moves from the account of the request, to another one', async () => {
    await create({ account: 2 });

    expect(chosen('move-from-account')).toBe('2');
    expect(chosen('move-to-account')).toBe('1');
  });

  it('keeps the first account as From for an account that is not open', async () => {
    await create({ account: 99 });

    expect(chosen('move-from-account')).toBe('1');
    expect(chosen('move-to-account')).toBe('2');
  });

  it('leaves From alone when the account belongs to a saving move', async () => {
    await create({ saving: 'savings:Vault', account: 2 });
    await pick('Between accounts');

    expect(chosen('move-from-account')).toBe('1');
  });

  it('says to add an account when a move between accounts has none', async () => {
    await create({}, []);

    expect(host.textContent).toContain('Add an account');
    expect(host.querySelector('form input')).toBeNull();
  });

  it('shows a page for the first savings when there are none', async () => {
    await create({}, [BANK], [aCategory('daily', 'sheet')]);
    await pick('Put in');

    expect(host.textContent).toContain('No savings yet.');
  });

  it('reports typed text as dirty', async () => {
    await create();
    expect(fixture.componentInstance.dirty()).toBe(false);
    await type('move-from-amount', '1');
    expect(fixture.componentInstance.dirty()).toBe(true);
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await create();
    expectNoEnglish(host, ['ZZ-bank', 'ZZ-vault', 'USD', 'UAH', 'EUR', 'JPY']);
  });
});
