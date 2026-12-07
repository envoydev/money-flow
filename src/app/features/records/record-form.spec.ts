import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatCheckboxHarness } from '@angular/material/checkbox/testing';
import { MatFormFieldHarness } from '@angular/material/form-field/testing';
import { aRecord, aStorage, aUser, CURRENCIES } from '../../../testing/api-fixtures';
import { Session } from '../../core/auth/session';
import { RecordDraft, RecordDraftStore } from './record-draft';
import { RecordForm } from './record-form';

const RECORDS_URL = '/api/records';

describe('RecordForm', () => {
  let fixture: ComponentFixture<RecordForm>;
  let httpMock: HttpTestingController;
  let host: HTMLElement;

  async function create(currencies = CURRENCIES.filter((c) => c.code !== 'JPY')) {
    fixture = TestBed.createComponent(RecordForm);
    fixture.componentRef.setInput('currencies', currencies);
    host = fixture.nativeElement;
    document.body.appendChild(host);
    await tick();
  }

  function control<T extends HTMLElement>(label: string): T {
    const labels = Array.from(host.querySelectorAll('label'));
    const found = labels.find((l) => l.textContent.trim().startsWith(label));
    const id = found?.getAttribute('for');
    const element = (id ? host.querySelector(`#${id}`) : found?.querySelector('input')) as T | null;
    if (!element) throw new Error(`no control labelled ${label}`);
    return element;
  }

  async function type(label: string, value: string) {
    const element = control<HTMLInputElement | HTMLSelectElement>(label);
    element.value = value;
    element.dispatchEvent(new Event('input'));
    element.dispatchEvent(new Event('change'));
    await fixture.whenStable();
  }

  async function tick() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function settled(check: () => void) {
    await vi.waitFor(() => {
      fixture.detectChanges();
      check();
    });
  }

  function required<T extends Element>(selector: string): T {
    const found = host.querySelector<T>(selector);
    if (!found) throw new Error(`nothing matches ${selector}`);
    return found;
  }

  const submitButton = () => required<HTMLButtonElement>('button[type="submit"]');
  const alertText = () => host.querySelector('[role="alert"]')?.textContent.trim();

  async function submit() {
    required('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 5, 23, 30));
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
    sessionStorage.clear();
    TestBed.inject(Session).signIn(aUser({ id: 7 }));
  });

  afterEach(() => {
    host.remove();
    httpMock.verify();
    vi.useRealTimers();
  });

  const DRAFT: RecordDraft = {
    occurredOn: '2026-03-04',
    amount: '42.50',
    refund: false,
    currency: 'UAH',
    direction: 'income',
    label: 'Salary part',
    storageId: '',
  };
  const store = () => TestBed.inject(RecordDraftStore);
  const failWith = (code: string, status: number) =>
    httpMock
      .expectOne(RECORDS_URL)
      .flush({ error: { code, message: 'x' } }, { status, statusText: 'x' });

  it('defaults to the local date, UAH and spend', async () => {
    await create([
      { code: 'EUR', exponent: 2 },
      { code: 'UAH', exponent: 2 },
      { code: 'USD', exponent: 2 },
    ]);
    expect(control<HTMLInputElement>('Date').value).toBe('2026-03-05');
    expect(control<HTMLSelectElement>('Currency').value).toBe('UAH');
    expect(control<HTMLSelectElement>('Direction').value).toBe('spend');
  });

  it('defaults to the first currency when UAH is absent', async () => {
    await create([
      { code: 'EUR', exponent: 2 },
      { code: 'USD', exponent: 2 },
    ]);
    expect(control<HTMLSelectElement>('Currency').value).toBe('EUR');
  });

  it('posts a negative amount for money back and emits created', async () => {
    await create();
    const created = vi.fn();
    fixture.componentInstance.created.subscribe(created);
    await type('Amount', '12.30');
    await type('Label', '  Coffee  ');
    control<HTMLInputElement>('Money back').click();
    await tick();
    await submit();
    const req = httpMock.expectOne(RECORDS_URL);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      occurredOn: '2026-03-05',
      amountMinor: -1230,
      currency: 'UAH',
      direction: 'spend',
      label: 'Coffee',
    });
    const record = aRecord({ id: 9 });
    req.flush(record, { status: 201, statusText: 'Created' });
    await settled(() => expect(created).toHaveBeenCalledWith(record));
    expect(control<HTMLInputElement>('Amount').value).toBe('');
    expect(control<HTMLInputElement>('Label').value).toBe('');
    expect(control<HTMLInputElement>('Money back').checked).toBe(false);
    expect(control<HTMLInputElement>('Date').value).toBe('2026-03-05');
    expect(control<HTMLSelectElement>('Currency').value).toBe('UAH');
  });

  it('omits an empty label', async () => {
    await create();
    await type('Amount', '5');
    await type('Label', '   ');
    await submit();
    const req = httpMock.expectOne(RECORDS_URL);
    expect('label' in req.request.body).toBe(false);
    req.flush(aRecord(), { status: 201, statusText: 'Created' });
    await tick();
  });

  it('keeps Add record focusable but marked busy while the post is pending, and ignores a second submit', async () => {
    await create();
    await type('Amount', '5');
    submitButton().focus();
    await submit();
    expect(submitButton().disabled).toBe(false);
    expect(submitButton().getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(submitButton());
    await submit();
    const req = httpMock.expectOne(RECORDS_URL);
    req.flush(aRecord(), { status: 201, statusText: 'Created' });
    await settled(() => expect(submitButton().getAttribute('aria-disabled')).not.toBe('true'));
  });

  it('moves focus to the amount after an empty submit', async () => {
    await create();
    submitButton().focus();
    await submit();
    await settled(() => expect(document.activeElement?.id).toBe('record-amount'));
    httpMock.expectNone(RECORDS_URL);
  });

  it('goes back to spend after a record is added', async () => {
    await create();
    await type('Direction', 'income');
    await type('Amount', '5');
    await submit();
    httpMock.expectOne(RECORDS_URL).flush(aRecord(), { status: 201, statusText: 'Created' });
    await settled(() => expect(control<HTMLInputElement>('Amount').value).toBe(''));
    expect(control<HTMLSelectElement>('Direction').value).toBe('spend');
  });

  describe('the draft kept when the session ends', () => {
    it('fills the form from a draft saved for the signed-in user', async () => {
      store().save(7, DRAFT);
      await create();
      expect(control<HTMLInputElement>('Amount').value).toBe('42.50');
      expect(control<HTMLInputElement>('Label').value).toBe('Salary part');
      expect(control<HTMLSelectElement>('Direction').value).toBe('income');
      expect(control<HTMLInputElement>('Date').value).toBe('2026-03-04');
    });

    it('drops a draft saved for another user', async () => {
      store().save(8, DRAFT);
      await create();
      expect(control<HTMLInputElement>('Amount').value).toBe('');
      expect(store().take(8)).toBeUndefined();
    });

    it('keeps the typed record when the post answers 401', async () => {
      await create();
      await type('Amount', '5');
      await type('Label', 'Bus');
      await submit();
      failWith('unauthenticated', 401);
      await settled(() => expect(alertText()).toBeDefined());
      expect(store().take(7)).toMatchObject({ amount: '5', label: 'Bus' });
    });

    it('forgets the draft once the record is added', async () => {
      await create();
      const save = vi.spyOn(store(), 'save');
      await type('Amount', '5');
      await submit();
      expect(save).toHaveBeenCalledWith(7, expect.objectContaining({ amount: '5' }));
      httpMock.expectOne(RECORDS_URL).flush(aRecord(), { status: 201, statusText: 'Created' });
      await settled(() => expect(control<HTMLInputElement>('Amount').value).toBe(''));
      expect(store().take(7)).toBeUndefined();
    });

    it('forgets the draft after a network failure', async () => {
      await create();
      const save = vi.spyOn(store(), 'save');
      await type('Amount', '5');
      await submit();
      expect(save).toHaveBeenCalledWith(7, expect.objectContaining({ amount: '5' }));
      httpMock.expectOne(RECORDS_URL).error(new ProgressEvent('error'));
      await settled(() => expect(alertText()).toContain('Connection lost'));
      expect(store().take(7)).toBeUndefined();
    });
  });

  describe('clearing the form alert', () => {
    async function connectionLost() {
      await type('Amount', '5');
      await submit();
      httpMock.expectOne(RECORDS_URL).error(new ProgressEvent('error'));
      await settled(() => expect(alertText()).toContain('Connection lost'));
    }

    it('clears Connection lost once the amount changes', async () => {
      await create();
      await connectionLost();
      await type('Amount', '6');
      await tick();
      expect(alertText()).toBeUndefined();
    });

    it('keeps Connection lost after the list reloads, so the record is not added twice', async () => {
      await create();
      fixture.componentRef.setInput('listVersion', { items: [] });
      await tick();
      await connectionLost();

      fixture.componentRef.setInput('listVersion', { items: [] });
      await tick();
      expect(alertText()).toContain('Connection lost');
    });

    it('clears any other alert after the list reloads, and keeps it while the list stays as it was', async () => {
      await create();
      const lastPage = { items: [] };
      fixture.componentRef.setInput('listVersion', lastPage);
      await tick();
      await type('Amount', '5');
      await submit();
      failWith('validation_failed', 400);
      await settled(() => expect(alertText()).toBe('Some of the entered values are not valid.'));

      fixture.componentRef.setInput('listVersion', lastPage);
      await tick();
      expect(alertText()).toBeDefined();

      fixture.componentRef.setInput('listVersion', { items: [] });
      await tick();
      expect(alertText()).toBeUndefined();
    });
  });

  it('shows the precision error and sends nothing', async () => {
    await create();
    await type('Amount', '1.234');
    await submit();
    httpMock.expectNone(RECORDS_URL);
    expect(host.querySelector('#record-amount-error')?.textContent).toContain('decimal place');
  });

  it('reads the exponent of the chosen currency', async () => {
    await create(CURRENCIES);
    await type('Currency', 'JPY');
    await type('Amount', '1.5');
    await submit();
    httpMock.expectNone(RECORDS_URL);
    expect(host.querySelector('#record-amount-error')?.textContent).toContain('whole');
  });

  it('shows an alert on a 400', async () => {
    await create();
    await type('Amount', '5');
    await submit();
    httpMock
      .expectOne(RECORDS_URL)
      .flush(
        { error: { code: 'validation_failed', message: 'bad' } },
        { status: 400, statusText: 'Bad Request' },
      );
    await settled(() => expect(alertText()).toBe('Some of the entered values are not valid.'));
    expect(control<HTMLInputElement>('Amount').value).toBe('5');
  });

  it('tells the user to reload on csrf_failed', async () => {
    await create();
    await type('Amount', '5');
    await submit();
    httpMock
      .expectOne(RECORDS_URL)
      .flush(
        { error: { code: 'csrf_failed', message: 'x' } },
        { status: 403, statusText: 'Forbidden' },
      );
    await settled(() => expect(alertText()).toContain('Reload the page'));
  });

  it('keeps the input, warns and requests a reload on a network error', async () => {
    await create();
    const reloadRequested = vi.fn();
    fixture.componentInstance.reloadRequested.subscribe(reloadRequested);
    await type('Amount', '5');
    await submit();
    httpMock.expectOne(RECORDS_URL).error(new ProgressEvent('error'));
    await settled(() =>
      expect(alertText()).toBe('Connection lost - check the list before you add it again.'),
    );
    expect(control<HTMLInputElement>('Amount').value).toBe('5');
    expect(reloadRequested).toHaveBeenCalledTimes(1);
  });

  describe('the storage', () => {
    const STORAGES = [aStorage({ id: 3, name: 'Bank' }), aStorage({ id: 4, name: 'Wallet' })];

    async function withStorages() {
      await create();
      fixture.componentRef.setInput('storages', STORAGES);
      await tick();
    }

    it('sends the chosen storage on a spend and keeps it for the next record', async () => {
      await withStorages();
      await type('Storage', '3');
      await type('Amount', '5');
      await submit();
      const req = httpMock.expectOne(RECORDS_URL);
      expect(req.request.body).toMatchObject({ direction: 'spend', storageId: 3 });
      req.flush(aRecord(), { status: 201, statusText: 'Created' });
      await settled(() => expect(control<HTMLInputElement>('Amount').value).toBe(''));
      expect(control<HTMLSelectElement>('Storage').value).toBe('3');
    });

    it('sends no storage and explains why when No storage is chosen', async () => {
      await withStorages();
      expect(control<HTMLSelectElement>('Storage').options[0]?.textContent.trim()).toBe(
        'No storage',
      );
      expect(host.textContent).toContain('No storage - no balance changes.');
      await type('Amount', '5');
      await submit();
      const req = httpMock.expectOne(RECORDS_URL);
      expect('storageId' in req.request.body).toBe(false);
      req.flush(aRecord(), { status: 201, statusText: 'Created' });
      await tick();
    });

    it('hides the storage for a planned record and never sends the old choice', async () => {
      await withStorages();
      await type('Storage', '3');
      await type('Direction', 'planned');
      expect(() => control('Storage')).toThrow();
      await type('Amount', '5');
      await submit();
      const req = httpMock.expectOne(RECORDS_URL);
      expect('storageId' in req.request.body).toBe(false);
      req.flush(aRecord(), { status: 201, statusText: 'Created' });
      await tick();
    });

    it('shows the full name of a long storage under the Storage select', async () => {
      const longName = 'Joint savings account at the bank near the station';
      await create();
      fixture.componentRef.setInput('storages', [aStorage({ id: 5, name: longName })]);
      await tick();
      await type('Storage', '5');
      await tick();
      expect(host.querySelector('#record-storage-name')?.textContent.trim()).toBe(longName);
      expect(control<HTMLSelectElement>('Storage').getAttribute('aria-describedby')).toBe(
        'record-storage-name',
      );
    });

    it('points a transfer at the Move form', async () => {
      await withStorages();
      await type('Direction', 'transfer');
      expect(host.textContent).toContain(
        'To move money between storages, use Move on the Storages page.',
      );
    });
  });

  it('puts every field in a Material form field, the refund box in mat-checkbox and Add record as the one filled button', async () => {
    await create();
    fixture.componentRef.setInput('storages', [aStorage()]);
    await tick();
    const loader = TestbedHarnessEnvironment.loader(fixture);
    const fields = await loader.getAllHarnesses(MatFormFieldHarness);
    const labels = await Promise.all(fields.map((field) => field.getLabel()));
    const looks = new Set(await Promise.all(fields.map((field) => field.getAppearance())));
    expect(looks).toEqual(new Set(['outline']));
    expect(labels).toEqual([
      'Date',
      'Amount',
      'Currency',
      'Direction',
      'Storage',
      'Label (optional)',
    ]);
    expect(await loader.getHarness(MatCheckboxHarness.with({ label: /Money back/ }))).toBeTruthy();
    const filled = await loader.getAllHarnesses(MatButtonHarness.with({ appearance: 'filled' }));
    expect(await Promise.all(filled.map((button) => button.getText()))).toEqual(['Add record']);
  });

  it('marks the empty amount invalid and points it at its error after a submit', async () => {
    await create();
    await submit();
    const amount = control<HTMLInputElement>('Amount');
    expect(amount.getAttribute('aria-invalid')).toBe('true');
    expect(amount.getAttribute('aria-describedby')?.split(' ')).toContain('record-amount-error');
  });
});
