import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  CURRENCIES,
  aCategory,
  aPeriod,
  aRecord,
  aSavingsLine,
  aStorage,
} from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { AddOpener } from '../../core/add-opener';
import type { Category } from '../../core/api/api-types';
import type { Bill } from '../../core/api/bills-api';
import type { SavingsLine } from '../../core/api/savings-api';
import { I18n } from '../../core/i18n/i18n';
import { RecordsChanged } from '../../core/records-changed';
import { BillsPage } from './bills-page';

const bill = (overrides: Partial<Bill>): Bill => ({
  ...aRecord({ currency: 'UAH', direction: 'planned', category: 'mandatory' }),
  status: 'to_pay',
  paidOn: null,
  ...overrides,
});

const LATE = bill({
  id: 1,
  note: 'ZZ-Rent',
  occurredOn: '2026-12-01',
  amountMinor: 30000,
  status: 'overdue',
});
const DUE = bill({ id: 2, note: 'ZZ-Power', occurredOn: '2026-12-20', amountMinor: 7000 });
const ASIDE = bill({
  id: 3,
  note: 'ZZ-Pot',
  occurredOn: null,
  amountMinor: 2000,
  status: 'set_aside',
});
const DONE = bill({
  id: 4,
  note: 'ZZ-Water',
  occurredOn: '2026-12-02',
  amountMinor: 1500,
  direction: 'spend',
  status: 'paid',
  paidOn: '2026-12-03',
});
const FOUR = [LATE, DUE, ASIDE, DONE];

const BILLS_URL = '/api/bills?period=2026-11-16&today=2026-12-07';
const PAID_URL = '/api/bills/2/paid';
const SAVINGS_URL = '/api/savings?period=2026-12-07';

describe('BillsPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;
  /** What the page hears when it asks for the names. */
  let nameAnswer: readonly Category[] | 'fail';

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => root().textContent.replace(/\s+/g, ' ');
  const names = (): string[] =>
    [...root().querySelectorAll('li.bill .name')].map((n) => n.textContent.trim());
  const tab = (word: string): HTMLButtonElement =>
    [...root().querySelectorAll<HTMLButtonElement>('.tabs button')].find((b) =>
      b.textContent.includes(word),
    )!;
  const billRow = (name: string): HTMLElement =>
    [...root().querySelectorAll<HTMLElement>('li.bill')].find((r) =>
      r.querySelector('.name')?.textContent.includes(name),
    )!;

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
    const requests = await vi.waitFor(() => {
      TestBed.tick();
      const found = http.match((req) => req.method === 'GET' && req.urlWithParams === url);
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    for (const request of requests) request.flush(body as object);
  }

  const PERIODS = {
    periods: [aPeriod(), aPeriod({ start: '2026-10-16', end: '2026-11-15' })],
    current: { start: '2026-11-16', end: '2026-12-15' },
  };

  async function answerNames(): Promise<void> {
    const read = await vi.waitFor(() => http.expectOne('/api/names'));
    if (nameAnswer === 'fail') read.flush(null, failure);
    else read.flush({ categories: nameAnswer, labels: [] });
  }

  /** With `accounts` or `savings` null that request is left for the test to answer. */
  async function open(
    bills: readonly Bill[] = FOUR,
    accounts: readonly object[] | null = [aStorage({ id: 5, name: 'ZZ-Card' })],
    savings: readonly SavingsLine[] | null = [],
  ) {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/bills', BillsPage);
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer('/api/currencies', { items: CURRENCIES });
    if (accounts !== null) await answer('/api/storages', { items: accounts });
    if (savings !== null) await answer(SAVINGS_URL, { items: savings });
    await answer(BILLS_URL, { items: bills });
    await answerNames();
    // A pending request keeps the app unstable, so settle() would never end.
    if (accounts === null || savings === null)
      await until(() => expect(root().querySelector('.tabs')).not.toBeNull());
    else await settle();
  }

  const failure = { status: 500, statusText: 'Error' };
  const payButton = (name: string): HTMLButtonElement =>
    billRow(name).querySelector<HTMLButtonElement>('button.pay')!;
  const retryButton = (): HTMLButtonElement =>
    root().querySelector<HTMLButtonElement>('app-load-failed button')!;

  async function pressPay(name: string): Promise<void> {
    billRow(name).querySelector<HTMLButtonElement>('button.pay')!.click();
    await settle();
  }

  async function paid(body: object, answerBill: Bill): Promise<void> {
    const put = await vi.waitFor(() => http.expectOne(PAID_URL));
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual(body);
    put.flush(answerBill);
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer(BILLS_URL, { items: FOUR.map((b) => (b.id === answerBill.id ? answerBill : b)) });
    await answer(SAVINGS_URL, { items: [] });
  }

  const PAID_DUE: Bill = { ...DUE, direction: 'spend', status: 'paid', paidOn: '2026-12-07' };
  const changes = (): number => TestBed.inject(RecordsChanged).count();

  async function sendPayment() {
    await pressPay('ZZ-Power');
    return vi.waitFor(() => http.expectOne(PAID_URL));
  }

  it('keeps Cancel off while the payment runs', async () => {
    await open();
    await pressPay('ZZ-Power');
    billRow('ZZ-Power').querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    const put = await vi.waitFor(() => http.expectOne(PAID_URL));
    TestBed.tick();
    harness.fixture.detectChanges();

    const cancel = billRow('ZZ-Power').querySelector<HTMLButtonElement>(
      '.pay-form button[type="button"]',
    )!;
    cancel.click();
    TestBed.tick();
    harness.fixture.detectChanges();

    expect(cancel.getAttribute('aria-disabled')).toBe('true');
    expect(billRow('ZZ-Power').querySelector('.pay-form')).not.toBeNull();

    put.flush(PAID_DUE);
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer(BILLS_URL, { items: FOUR });
    await answer(SAVINGS_URL, { items: [] });
  });

  it('tells the other pages about a paid bill and reads the bills again', async () => {
    await open(FOUR, []);
    TestBed.inject(RecordsChanged).notify();
    TestBed.tick();
    http.expectOne(BILLS_URL); // left unanswered: the write below stops it
    await answer(SAVINGS_URL, { items: [] });
    await answer('/api/periods?today=2026-12-07', PERIODS);
    const before = changes();
    // Not sendPayment: the app is not stable while a read is pending.
    payButton('ZZ-Power').click();
    const put = await vi.waitFor(() => http.expectOne(PAID_URL));

    put.flush(PAID_DUE);
    const added = bill({ id: 9, note: 'ZZ-New', occurredOn: '2026-12-22', amountMinor: 100 });
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer(BILLS_URL, { items: [PAID_DUE, added] });
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    expect(changes()).toBe(before + 1);
    expect(names()).toContain('ZZ-New');
  });

  it('tells the other pages about an undone payment', async () => {
    await open();
    const before = changes();
    billRow('ZZ-Water').querySelector<HTMLButtonElement>('button.undo')!.click();
    const undo = await vi.waitFor(() => http.expectOne('/api/bills/4/paid?today=2026-12-07'));

    undo.flush({ ...DONE, direction: 'planned', status: 'to_pay', paidOn: null });
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer(BILLS_URL, { items: FOUR });
    await answer(SAVINGS_URL, { items: [] });

    expect(changes()).toBe(before + 1);
  });

  const lost = () => new ProgressEvent('error');

  it('reads the bills again when the answer to a payment is lost', async () => {
    await open(FOUR, []);
    const before = changes();
    const put = await sendPayment();

    put.error(lost());
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer(BILLS_URL, { items: [LATE, PAID_DUE] });
    await answer(SAVINGS_URL, { items: [] });
    await until(() => expect(billRow('ZZ-Power').textContent).toContain('Paid'));

    expect(changes()).toBe(before + 1);
    expect(root().querySelector('[role="alert"]')).not.toBeNull();
  });

  it('closes the account question of a bill that a lost answer had paid', async () => {
    await open();
    await pressPay('ZZ-Power');
    billRow('ZZ-Power').querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    const put = await vi.waitFor(() => http.expectOne(PAID_URL));

    put.error(lost());
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer(BILLS_URL, { items: [LATE, PAID_DUE] });
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    expect(billRow('ZZ-Power').querySelector('.pay-form')).toBeNull();
  });

  it('keeps the list and the account question when the read after a lost payment fails', async () => {
    await open();
    await pressPay('ZZ-Power');
    billRow('ZZ-Power').querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    const put = await vi.waitFor(() => http.expectOne(PAID_URL));

    put.error(lost());
    for (const url of ['/api/periods?today=2026-12-07', BILLS_URL]) {
      const read = await vi.waitFor(() => {
        TestBed.tick();
        return http.expectOne((req) => req.urlWithParams === url);
      });
      read.flush(null, failure);
    }
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    expect(billRow('ZZ-Power').querySelector('.pay-form')).not.toBeNull();
    expect(root().querySelector('.problem')?.textContent).toContain('cannot be reached');
    expect(root().querySelector('app-load-failed')).not.toBeNull();
  });

  it('does not ask for the account again on Undo of a payment a lost answer had made', async () => {
    await open();
    await pressPay('ZZ-Power');
    billRow('ZZ-Power').querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    const put = await vi.waitFor(() => http.expectOne(PAID_URL));
    put.error(lost());
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer(BILLS_URL, { items: [LATE, PAID_DUE] });
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    billRow('ZZ-Power').querySelector<HTMLButtonElement>('button.undo')!.click();
    (await vi.waitFor(() => http.expectOne('/api/bills/2/paid?today=2026-12-07'))).flush(DUE);
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer(BILLS_URL, { items: [LATE, DUE] });
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    expect(billRow('ZZ-Power').querySelector('.pay-form')).toBeNull();
  });

  it('reads the bills again when the answer to Undo is lost', async () => {
    await open();
    const before = changes();
    billRow('ZZ-Water').querySelector<HTMLButtonElement>('button.undo')!.click();
    const undo = await vi.waitFor(() => http.expectOne('/api/bills/4/paid?today=2026-12-07'));

    undo.error(lost());
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer(BILLS_URL, { items: FOUR });
    await answer(SAVINGS_URL, { items: [] });
    await settle();

    expect(changes()).toBe(before + 1);
  });

  beforeEach(() => {
    nameAnswer = [];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'bills', component: BillsPage },
          { path: 'other', children: [] },
        ]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('splits four bills into the tabs the server statuses name, with counts', async () => {
    await open();

    expect(root().querySelector('h1')?.textContent).toContain('Bills');
    expect(tab('All').textContent).toContain('4');
    expect(tab('To pay').textContent).toContain('1');
    expect(tab('Overdue').textContent).toContain('1');
    expect(tab('Done').textContent).toContain('1');
    expect(names()).toEqual(['ZZ-Rent', 'ZZ-Power', 'ZZ-Pot', 'ZZ-Water']);

    tab('Overdue').click();
    await settle();
    expect(names()).toEqual(['ZZ-Rent']);
    tab('To pay').click();
    await settle();
    expect(names()).toEqual(['ZZ-Power']);
    tab('Done').click();
    await settle();
    expect(names()).toEqual(['ZZ-Water']);
  });

  it('gives each status a word and an icon, and no paid button to a set aside row', async () => {
    await open();

    expect(billRow('ZZ-Rent').querySelector('.status')?.textContent).toContain('Overdue');
    expect(billRow('ZZ-Rent').querySelector('.status app-icon')).not.toBeNull();
    expect(billRow('ZZ-Power').querySelector('.status')?.textContent).toContain('To pay');
    expect(billRow('ZZ-Pot').querySelector('.status')?.textContent).toContain('Set aside');
    expect(billRow('ZZ-Water').querySelector('.status')?.textContent).toContain('Paid');
    expect(billRow('ZZ-Pot').querySelector('button.pay')).toBeNull();
    expect(billRow('ZZ-Water').querySelector('button.pay')).toBeNull();
  });

  it('sums the shown bills per currency', async () => {
    await open();
    tab('To pay').click();
    await settle();

    expect(root().querySelector('.sums')?.textContent).toContain('70.00 UAH');
  });

  it('asks for the account when one exists, pays today, and moves the row to Done', async () => {
    await open();
    await pressPay('ZZ-Power');
    const select = billRow('ZZ-Power').querySelector<HTMLSelectElement>('select');
    expect(select?.value).toBe('5');

    billRow('ZZ-Power')
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    await paid(
      { paidOn: '2026-12-07', storageId: 5 },
      { ...DUE, direction: 'spend', status: 'paid', paidOn: '2026-12-07', storageId: 5 },
    );
    await until(() => expect(root().querySelector('.notice')?.textContent).toContain('ZZ-Power'));

    expect(tab('Done').textContent).toContain('2');
    tab('Done').click();
    await settle();
    expect(names()).toEqual(['ZZ-Power', 'ZZ-Water']);
  });

  it('pays at once with no account question when there is no account', async () => {
    await open(FOUR, []);
    await pressPay('ZZ-Power');

    expect(billRow('ZZ-Power').querySelector('select')).toBeNull();
    await paid(
      { paidOn: '2026-12-07' },
      { ...DUE, direction: 'spend', status: 'paid', paidOn: '2026-12-07' },
    );
    await until(() => expect(tab('Done').textContent).toContain('2'));
  });

  describe('a payment from the savings', () => {
    const SAVINGS = [
      aSavingsLine(),
      aSavingsLine({ category: 'savings:ZZ-usd', currency: 'USD' }),
      aSavingsLine({ category: 'pot:ZZ-list', kind: 'pot', savedMinor: null }),
    ];
    const select = (): HTMLSelectElement | null => billRow('ZZ-Power').querySelector('select');
    const places = (): string[] => [...select()!.options].map((o) => o.textContent.trim());
    const confirm = () =>
      billRow('ZZ-Power')
        .querySelector('form')
        ?.dispatchEvent(new Event('submit', { cancelable: true }));
    const pick = async (title: string): Promise<void> => {
      const element = select()!;
      element.value = [...element.options].find((o) => o.textContent.trim() === title)!.value;
      element.dispatchEvent(new Event('change'));
      await settle();
    };

    it('asks for the saving with no account, and pays from none unless one is picked', async () => {
      await open(FOUR, [], SAVINGS);
      await pressPay('ZZ-Power');

      http.expectNone(PAID_URL);
      expect(billRow('ZZ-Power').querySelector('mat-label')?.textContent).toBe('From where?');
      expect(places()).toEqual(['Not from savings', 'ZZ']);
      expect(select()?.value).toBe('');

      confirm();
      await paid({ paidOn: '2026-12-07' }, PAID_DUE);
    });

    it('sends the picked saving', async () => {
      await open(FOUR, [], SAVINGS);
      await pressPay('ZZ-Power');
      await pick('ZZ');

      confirm();
      await paid(
        { paidOn: '2026-12-07', saving: 'savings:ZZ' },
        { ...PAID_DUE, saving: 'savings:ZZ' },
      );
    });

    it('pays at once when no saving holds the currency of the bill', async () => {
      await open(FOUR, [], SAVINGS.slice(1));
      await pressPay('ZZ-Power');

      expect(select()).toBeNull();
      await paid({ paidOn: '2026-12-07' }, PAID_DUE);
    });

    it('offers the savings after the accounts, with the first account chosen', async () => {
      await open(FOUR, undefined, SAVINGS);
      await pressPay('ZZ-Power');

      expect(places()).toEqual(['ZZ-Card', 'ZZ', 'No account']);
      expect(select()?.value).toBe('5');

      await pick('ZZ');
      confirm();
      await paid({ paidOn: '2026-12-07', saving: 'savings:ZZ' }, PAID_DUE);
    });

    it('pays nothing when the savings did not load, and asks only for them again', async () => {
      await open(FOUR, [], null);
      http.expectOne(SAVINGS_URL).flush(null, failure);
      await settle();
      expect(root().querySelector('app-load-failed')?.textContent).toContain(
        'Your savings could not be loaded.',
      );
      await pressPay('ZZ-Power');
      http.expectNone(PAID_URL);

      retryButton().click();
      await answer(SAVINGS_URL, { items: SAVINGS });
      await settle();
      expect(root().querySelector('app-load-failed')).toBeNull();
      await pressPay('ZZ-Power');
      expect(places()).toEqual(['Not from savings', 'ZZ']);
    });

    it('asks for a saving that got its first money while the page was open', async () => {
      await open(FOUR, [], []);

      TestBed.inject(RecordsChanged).notify();
      await answer('/api/periods?today=2026-12-07', PERIODS);
      await answer(BILLS_URL, { items: FOUR });
      await answer(SAVINGS_URL, { items: SAVINGS });
      await settle();
      await pressPay('ZZ-Power');

      http.expectNone(PAID_URL);
      expect(places()).toEqual(['Not from savings', 'ZZ']);
    });

    it('keeps the question and its pick, and says so, when a later read of the savings fails', async () => {
      await open(FOUR, [], SAVINGS);
      await pressPay('ZZ-Power');
      await pick('ZZ');

      TestBed.inject(RecordsChanged).notify();
      await answer('/api/periods?today=2026-12-07', PERIODS);
      await answer(BILLS_URL, { items: FOUR });
      (await vi.waitFor(() => http.expectOne(SAVINGS_URL))).flush(null, failure);
      await settle();

      expect(root().querySelector('app-load-failed')?.textContent).toContain(
        'Your savings could not be loaded.',
      );
      expect(select()?.selectedOptions[0]?.textContent.trim()).toBe('ZZ');
    });

    it('asks in Ukrainian, with the Ukrainian name of the saving', async () => {
      TestBed.inject(I18n).setLang('uk');
      nameAnswer = [aCategory('savings:ZZ', 'savings', null, 'ЗЗ-скарб')];
      await open(FOUR, [], SAVINGS);
      await pressPay('ZZ-Power');

      expect(places()).toEqual(['Не із заощаджень', 'ЗЗ-скарб']);
      expectNoEnglish(root(), ['ZZ-Rent', 'ZZ-Power', 'ZZ-Pot', 'ZZ-Water', 'UAH']);
    });
  });

  it('holds Mark as paid back while the accounts load', async () => {
    await open(FOUR, null);
    const storages = http.expectOne('/api/storages');

    expect(payButton('ZZ-Power').getAttribute('aria-disabled')).toBe('true');
    payButton('ZZ-Power').click();
    TestBed.tick();
    http.expectNone(PAID_URL);

    storages.flush({ items: [aStorage({ id: 5, name: 'ZZ-Card' })] });
    await settle();
    await pressPay('ZZ-Power');
    expect(billRow('ZZ-Power').querySelector('select')).not.toBeNull();
  });

  it('pays nothing when the accounts did not load, and asks for them again', async () => {
    await open(FOUR, null);
    http.expectOne('/api/storages').flush(null, failure);
    await settle();

    expect(root().querySelector('app-load-failed')?.textContent).toContain(
      'The accounts could not be loaded.',
    );
    await pressPay('ZZ-Power');
    http.expectNone(PAID_URL);

    retryButton().click();
    await answer('/api/storages', { items: [aStorage({ id: 5, name: 'ZZ-Card' })] });
    await settle();
    expect(root().querySelector('app-load-failed')).toBeNull();
    await pressPay('ZZ-Power');
    expect(billRow('ZZ-Power').querySelector('select')).not.toBeNull();
  });

  it('clears the old error when the payment is tried again', async () => {
    await open();
    await pressPay('ZZ-Power');
    const confirm = () =>
      billRow('ZZ-Power')
        .querySelector('form')
        ?.dispatchEvent(new Event('submit', { cancelable: true }));
    confirm();
    (await vi.waitFor(() => http.expectOne(PAID_URL))).flush(null, failure);
    await until(() => expect(root().querySelector('.problem')).not.toBeNull());

    confirm();
    await paid(
      { paidOn: '2026-12-07', storageId: 5 },
      { ...DUE, direction: 'spend', status: 'paid', paidOn: '2026-12-07', storageId: 5 },
    );
    await until(() => expect(root().querySelector('.notice')?.textContent).not.toBe(''));

    expect(root().querySelector('.problem')).toBeNull();
  });

  it('offers a new read of the periods when it failed, not Loading for ever', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/bills', BillsPage);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: [] });
    await answer(SAVINGS_URL, { items: [] });
    http.expectOne('/api/periods?today=2026-12-07').flush(null, failure);
    await answerNames();
    await settle();

    expect(text()).not.toContain('Loading');
    retryButton().click();
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer(BILLS_URL, { items: FOUR });
    await settle();
    expect(names()).toHaveLength(4);
  });

  it('has the empty status in the page before a payment, and puts the notice into it', async () => {
    await open(FOUR, []);
    const status = root().querySelector('[role="status"]');
    expect(status?.textContent).toBe('');

    await pressPay('ZZ-Power');
    await paid(
      { paidOn: '2026-12-07' },
      { ...DUE, direction: 'spend', status: 'paid', paidOn: '2026-12-07' },
    );

    await until(() => expect(status?.textContent).toContain('ZZ-Power'));
  });

  it('brings a paid bill back with Undo from the notice', async () => {
    await open(FOUR, []);
    await pressPay('ZZ-Power');
    await paid(
      { paidOn: '2026-12-07' },
      { ...DUE, direction: 'spend', status: 'paid', paidOn: '2026-12-07' },
    );
    await until(() => expect(root().querySelector('.notice button')).not.toBeNull());

    root().querySelector<HTMLButtonElement>('.notice button')?.click();
    const undo = await vi.waitFor(() => http.expectOne('/api/bills/2/paid?today=2026-12-07'));
    expect(undo.request.method).toBe('DELETE');
    undo.flush(DUE);
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer(BILLS_URL, { items: FOUR });
    await answer(SAVINGS_URL, { items: [] });
    await until(() => expect(tab('To pay').textContent).toContain('1'));

    expect(tab('Done').textContent).toContain('1');
    expect(root().querySelector('.notice')?.textContent).toBe('');
  });

  it('leaves the row and shows the reason when the call is refused', async () => {
    await open(FOUR, []);
    await pressPay('ZZ-Power');
    const put = await vi.waitFor(() => http.expectOne(PAID_URL));
    put.flush(
      { error: { code: 'conflict', message: 'No.', reason: 'bill_not_planned' } },
      { status: 409, statusText: 'Conflict' },
    );
    await until(() => expect(root().querySelector('[role="alert"]')).not.toBeNull());

    expect(root().querySelector('[role="alert"]')?.textContent).toContain(
      'Only a bill that waits for payment can be marked as paid.',
    );
    expect(tab('To pay').textContent).toContain('1');
    expect(names()).toContain('ZZ-Power');
  });

  it('explains an empty period with one button that opens the Add form', async () => {
    await open([]);

    const buttons = root().querySelectorAll('app-empty-state button');
    expect(buttons).toHaveLength(1);
    (buttons[0] as HTMLButtonElement).click();

    expect(TestBed.inject(AddOpener).request()).toEqual({
      tab: 'spend',
      category: 'mandatory',
      notPaid: true,
    });
  });

  it('names a past period when the Add form opens from it', async () => {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/bills?period=2026-10-16', BillsPage);
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: [] });
    await answer(SAVINGS_URL, { items: [] });
    await answer('/api/bills?period=2026-10-16&today=2026-12-07', { items: [] });
    await answerNames();
    await settle();

    root().querySelector<HTMLButtonElement>('app-empty-state button')!.click();

    expect(TestBed.inject(AddOpener).request()?.period).toBe('2026-10-16');
  });

  it('reads the periods once, with the new day, on a page opened after midnight', async () => {
    await open();
    await harness.navigateByUrl('/other');

    vi.setSystemTime(new Date(2026, 11, 8, 8, 0));
    await harness.navigateByUrl('/bills', BillsPage);
    const periods = await vi.waitFor(() => {
      TestBed.tick();
      const found = http.match((req) => req.url === '/api/periods');
      expect(found.length).toBeGreaterThan(0);
      return found;
    });

    expect(periods.map((req) => req.request.urlWithParams)).toEqual([
      '/api/periods?today=2026-12-08',
    ]);
    periods[0]!.flush(PERIODS);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: [] });
    await answer('/api/savings?period=2026-12-08', { items: [] });
    await answer('/api/bills?period=2026-11-16&today=2026-12-08', { items: FOUR });
    await answerNames();
    await settle();
  });

  it('asks for nothing again on a query change the same day', async () => {
    await open();

    await harness.navigateByUrl('/bills?from=menu');
    // Not settle(): a request this must not make would never let the app get stable.
    TestBed.tick();

    http.expectNone(() => true);
  });

  it('reads the bills with the new day and keeps the account question and its pick', async () => {
    await open(FOUR, [aStorage({ id: 5 }), aStorage({ id: 6, name: 'ZZ-Cash' })]);
    await pressPay('ZZ-Power');
    const select = billRow('ZZ-Power').querySelector('select')!;
    select.value = '6';
    select.dispatchEvent(new Event('change'));
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');

    vi.setSystemTime(new Date(2026, 11, 8, 8, 0));
    document.dispatchEvent(new Event('visibilitychange'));
    await answer('/api/periods?today=2026-12-08', PERIODS);
    await answer('/api/bills?period=2026-11-16&today=2026-12-08', { items: FOUR });
    await answer('/api/savings?period=2026-12-08', { items: [] });
    await settle();

    expect(billRow('ZZ-Power').querySelector('select')?.value).toBe('6');
  });

  it('adds up only what is still to pay, not the paid and set aside rows', async () => {
    await open();

    expect(root().querySelector('.sums')?.textContent).toContain('Still to pay');
    expect(root().querySelector('.sums')?.textContent).toContain('370.00 UAH');
  });

  it('keeps the keyboard on the row through Mark as paid, Cancel and Confirm', async () => {
    await open();
    await pressPay('ZZ-Power');
    expect(document.activeElement).toBe(billRow('ZZ-Power').querySelector('select'));

    billRow('ZZ-Power').querySelector<HTMLButtonElement>('form button[type="button"]')?.click();
    await settle();
    expect(document.activeElement).toBe(billRow('ZZ-Power').querySelector('button.pay'));

    await pressPay('ZZ-Power');
    billRow('ZZ-Power')
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    await paid(
      { paidOn: '2026-12-07', storageId: 5 },
      { ...DUE, direction: 'spend', status: 'paid', paidOn: '2026-12-07', storageId: 5 },
    );
    await until(() =>
      expect(document.activeElement).toBe(billRow('ZZ-Power').querySelector('button.undo')),
    );
  });

  it('shows the new period when a payment is answered after the period changed', async () => {
    await open(FOUR, []);
    await pressPay('ZZ-Power');
    const put = await vi.waitFor(() => http.expectOne(PAID_URL));
    await harness.navigateByUrl('/bills?period=2026-10-16');
    TestBed.tick();
    const late = http.expectOne('/api/bills?period=2026-10-16&today=2026-12-07');

    put.flush({ ...DUE, direction: 'spend', status: 'paid', paidOn: '2026-12-07' });
    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer(SAVINGS_URL, { items: [] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    TestBed.tick();
    expect(late.cancelled).toBe(false);
    late.flush({ items: [LATE] });
    // The payment changed records, so the period is read once more after the load ends.
    await answer('/api/bills?period=2026-10-16&today=2026-12-07', { items: [LATE] });
    await settle();

    expect(names()).toHaveLength(1);
    expect(root().querySelector('.notice')?.textContent).toBe('');
  });

  it('drops the error of a payment when the period changes', async () => {
    await open(FOUR, []);
    await pressPay('ZZ-Power');
    const put = await vi.waitFor(() => http.expectOne(PAID_URL));
    put.flush(null, { status: 500, statusText: 'Error' });
    await until(() => expect(root().querySelector('[role="alert"]')).not.toBeNull());

    await harness.navigateByUrl('/bills?period=2026-10-16');
    await answer('/api/bills?period=2026-10-16&today=2026-12-07', { items: FOUR });
    await settle();

    expect(root().querySelector('[role="alert"]')).toBeNull();
  });

  it('keeps the error of a late answer off the period it does not belong to', async () => {
    await open(FOUR, []);
    await pressPay('ZZ-Power');
    const put = await vi.waitFor(() => http.expectOne(PAID_URL));
    await harness.navigateByUrl('/bills?period=2026-10-16');
    await answer('/api/bills?period=2026-10-16&today=2026-12-07', { items: FOUR });

    put.flush(null, { status: 500, statusText: 'Error' });
    await settle();

    expect(root().querySelector('[role="alert"]')).toBeNull();
  });

  it('drops the Paid notice and an open account question when the period changes', async () => {
    await open(FOUR, []);
    await pressPay('ZZ-Power');
    await paid(
      { paidOn: '2026-12-07' },
      { ...DUE, direction: 'spend', status: 'paid', paidOn: '2026-12-07' },
    );
    await until(() => expect(root().querySelector('.notice')?.textContent).not.toBe(''));

    await harness.navigateByUrl('/bills?period=2026-10-16');
    await answer('/api/bills?period=2026-10-16&today=2026-12-07', { items: FOUR });
    await settle();

    expect(root().querySelector('.notice')?.textContent).toBe('');
  });

  it('loads the numbers again after a record is saved elsewhere', async () => {
    await open();
    TestBed.inject(RecordsChanged).notify();
    TestBed.tick();

    await answer('/api/periods?today=2026-12-07', PERIODS);
    await answer(BILLS_URL, { items: [LATE] });
    await answer(SAVINGS_URL, { items: [] });
    await until(() => expect(tab('All').textContent).toContain('1'));
    expect(names()).toEqual(['ZZ-Rent']);
  });

  it('names a bill with no note by the Ukrainian name of its category', async () => {
    TestBed.inject(I18n).setLang('uk');
    nameAnswer = [aCategory('ZZ-Rent', 'custom', null, 'ЗЗ-оренда')];
    await open([bill({ id: 5, category: 'ZZ-Rent' })]);

    expect(names()).toEqual(['ЗЗ-оренда']);
  });

  it('keeps the bills with their stored names when the names do not load', async () => {
    TestBed.inject(I18n).setLang('uk');
    nameAnswer = 'fail';
    await open([bill({ id: 5, category: 'ZZ-Rent' })]);

    expect(names()).toEqual(['ZZ-Rent']);
    expect(root().querySelector('app-load-failed')).toBeNull();
  });

  it('shows the Ukrainian name of a Cyrillic category in the English view', async () => {
    nameAnswer = [
      aCategory('ЗЗ-Зразок', 'custom', null, 'ЗЗ-Авто'),
      aCategory('ZZ-Rent', 'custom', null, 'ЗЗ-оренда'),
    ];
    await open([bill({ id: 5, category: 'ЗЗ-Зразок' }), bill({ id: 6, category: 'ZZ-Rent' })]);

    expect(names()).toEqual(['ЗЗ-Авто', 'ZZ-Rent']);
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open();

    expect(root().querySelector('h1')?.textContent).toContain('Платежі');
    expect(text()).toContain('Прострочено');
    expectNoEnglish(root(), ['ZZ-Rent', 'ZZ-Power', 'ZZ-Pot', 'ZZ-Water', 'UAH']);
  });

  it('says in Ukrainian that the accounts did not load', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open(FOUR, null);
    http.expectOne('/api/storages').flush(null, failure);
    await settle();

    expect(root().querySelector('app-load-failed')?.textContent).toContain('рахунки');
    expectNoEnglish(root(), ['ZZ-Rent', 'ZZ-Power', 'ZZ-Pot', 'ZZ-Water', 'UAH']);
  });

  async function openFailing(failing: '/api/currencies' | typeof BILLS_URL): Promise<void> {
    const bodies = {
      '/api/periods?today=2026-12-07': PERIODS,
      '/api/currencies': { items: CURRENCIES },
      '/api/storages': { items: [aStorage({ id: 5, name: 'ZZ-Card' })] },
      [SAVINGS_URL]: { items: [] },
      [BILLS_URL]: { items: FOUR },
    };
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/bills', BillsPage);
    for (const [url, body] of Object.entries(bodies)) {
      if (url !== failing) {
        await answer(url, body);
        continue;
      }
      const request = await vi.waitFor(() => {
        TestBed.tick();
        return http.expectOne((req) => req.urlWithParams === url);
      });
      request.flush(null, failure);
    }
    await answerNames();
    await settle();
  }

  it('reads only the bills again after they failed, then shows the rows', async () => {
    await openFailing(BILLS_URL);
    expect(text()).toContain('The bills could not be loaded.');

    retryButton().click();
    TestBed.tick();
    const requests = http.match(() => true);
    expect(requests.map((req) => req.request.urlWithParams)).toEqual([BILLS_URL]);
    requests[0]!.flush({ items: FOUR });
    await settle();
    expect(billRow('ZZ-Rent')).toBeDefined();
  });

  it('shows no row without the currencies and reads only them again', async () => {
    await openFailing('/api/currencies');
    expect(root().querySelector('li.bill')).toBeNull();

    retryButton().click();
    TestBed.tick();
    expect(http.match(() => true).map((req) => req.request.url)).toEqual(['/api/currencies']);
  });

  it('says in Ukrainian that the bills could not be read', async () => {
    TestBed.inject(I18n).setLang('uk');
    await openFailing(BILLS_URL);
    expect(root().querySelector('app-load-failed')).not.toBeNull();
    expectNoEnglish(root(), []);
  });
});
