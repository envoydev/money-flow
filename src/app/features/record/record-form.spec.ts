import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { aRecord, aUser, CURRENCIES } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import type { Budget } from '../../core/api/budget-api';
import { Session } from '../../core/auth/session';
import { I18n } from '../../core/i18n/i18n';
import { RecordDraft, RecordDraftStore } from './record-draft';
import { RecordForm, type RecordStart } from './record-form';

const RECORDS_URL = '/api/records';
const START: RecordStart = { occurredOn: '2026-12-07', block: 'ZZ-daily', amount: '' };
const NO_BUDGET: Budget = {
  month: '2026-11',
  period: { start: '2026-11-16', end: '2026-12-15' },
  lines: [],
};
const BUDGET: Budget = {
  ...NO_BUDGET,
  lines: [
    { category: 'ZZ-daily', currency: 'UAH', plannedMinor: 50000, spentMinor: 15000 },
    { category: 'ZZ-rent', currency: 'UAH', plannedMinor: null, spentMinor: 15000 },
  ],
};

describe('RecordForm', () => {
  let fixture: ComponentFixture<RecordForm>;
  let httpMock: HttpTestingController;
  let host: HTMLElement;

  async function create(
    start: RecordStart = START,
    cell: number | null = null,
    budget: Budget | 'fail' = NO_BUDGET,
  ): Promise<void> {
    fixture = TestBed.createComponent(RecordForm);
    fixture.componentRef.setInput(
      'currencies',
      CURRENCIES.filter((c) => c.code !== 'JPY'),
    );
    fixture.componentRef.setInput('start', start);
    fixture.componentRef.setInput('unsettledCellId', cell);
    fixture.componentRef.setInput('blockNames', ['ZZ-daily', 'ZZ-rent']);
    host = fixture.nativeElement;
    document.body.appendChild(host);
    fixture.detectChanges();
    await answerBudget(budget);
    await tick();
  }

  async function answerBudget(budget: Budget | 'fail', day?: string): Promise<void> {
    const request = await vi.waitFor(() => {
      TestBed.tick();
      return httpMock.expectOne(
        (req) => req.url === '/api/budget' && (day === undefined || req.params.get('day') === day),
      );
    });
    if (budget === 'fail') {
      request.flush(
        { error: { code: 'internal', message: 'x' } },
        { status: 500, statusText: 'Server Error' },
      );
    } else {
      request.flush(budget);
    }
  }

  const hint = () => host.querySelector('#record-budget-hint')?.textContent.trim() ?? '';

  function control<T extends HTMLElement>(label: string): T {
    const labels = Array.from(host.querySelectorAll('label'));
    const found = labels.find((l) => l.textContent.trim().startsWith(label));
    const id = found?.getAttribute('for');
    const element = (id ? host.querySelector(`#${id}`) : found?.querySelector('input')) as T | null;
    if (!element) throw new Error(`no control labelled ${label}`);
    return element;
  }

  async function type(label: string, value: string): Promise<void> {
    const element = control<HTMLInputElement | HTMLSelectElement>(label);
    element.value = value;
    element.dispatchEvent(new Event('input'));
    element.dispatchEvent(new Event('change'));
    await fixture.whenStable();
  }

  async function addLabel(value: string): Promise<void> {
    await type('Add a label', value);
    control('Add a label').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }),
    );
    await tick();
  }

  async function tick(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function submit(): Promise<void> {
    host.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
  }

  const alertText = () => host.querySelector('[role="alert"]')?.textContent.trim();
  const store = () => TestBed.inject(RecordDraftStore);
  const failWith = (code: string, status: number, message = 'x') =>
    httpMock
      .expectOne(RECORDS_URL)
      .flush({ error: { code, message } }, { status, statusText: 'x' });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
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

  it('starts from the given day, block and amount, in UAH and spend', async () => {
    await create({ occurredOn: '2026-11-16', block: 'ZZ-rent', amount: '12.50' });

    expect(control<HTMLInputElement>('Date').value).toBe('2026-11-16');
    expect(control<HTMLInputElement>('Category').value).toBe('ZZ-rent');
    expect(control<HTMLInputElement>('Amount').value).toBe('12.50');
    expect(control<HTMLSelectElement>('Currency').value).toBe('UAH');
    expect(control<HTMLSelectElement>('Direction').value).toBe('spend');
  });

  it('offers the known blocks as suggestions', async () => {
    await create();

    const options = Array.from(host.querySelectorAll('#record-block-names option'));
    expect(options.map((o) => o.getAttribute('value'))).toEqual(['ZZ-daily', 'ZZ-rent']);
  });

  it('posts the block, the labels, the text and a refund as a negative amount', async () => {
    await create();
    const created = vi.fn();
    fixture.componentInstance.created.subscribe(created);
    await type('Amount', '12.30');
    await type('Text', '  ZZ-coffee  ');
    await addLabel('ZZ-food');
    control<HTMLInputElement>('Money back').click();
    await submit();

    const req = httpMock.expectOne(RECORDS_URL);
    expect(req.request.body).toEqual({
      occurredOn: '2026-12-07',
      amountMinor: -1230,
      currency: 'UAH',
      direction: 'spend',
      category: 'ZZ-daily',
      labels: ['ZZ-food'],
      counted: true,
      label: 'ZZ-coffee',
    });
    const record = aRecord({ id: 9 });
    req.flush(record, { status: 201, statusText: 'Created' });
    await vi.waitFor(() => expect(created).toHaveBeenCalledWith(record));
  });

  it('counts a new record at first, and posts it as not counted when the box is cleared', async () => {
    await create();
    await type('Amount', '5');
    const box = control<HTMLInputElement>('Count in the totals');
    expect(box.checked).toBe(true);
    const hint = host.querySelector(`#${box.getAttribute('aria-describedby')}`);
    expect(hint?.textContent).toContain('between your own places');

    box.click();
    await submit();

    const req = httpMock.expectOne(RECORDS_URL);
    expect(req.request.body.counted).toBe(false);
    req.flush(aRecord({ counted: false }), { status: 201, statusText: 'Created' });
  });

  it('posts no block as null', async () => {
    await create({ ...START, block: '' });
    await type('Amount', '5');
    await submit();

    const req = httpMock.expectOne(RECORDS_URL);
    expect(req.request.body.category).toBeNull();
    req.flush(aRecord(), { status: 201, statusText: 'Created' });
  });

  it("refuses the reserved block name '-'", async () => {
    await create({ ...START, block: '-' });
    await type('Amount', '5');
    await submit();

    httpMock.expectNone(RECORDS_URL);
    expect(host.querySelector('#record-block-error')?.textContent).toContain('not a category name');
  });

  it('moves focus to the amount after an empty submit', async () => {
    await create();
    await submit();

    await vi.waitFor(() => expect(document.activeElement?.id).toBe('record-amount'));
    httpMock.expectNone(RECORDS_URL);
  });

  it('posts the sheet cell it settles and shows the message of a 409', async () => {
    await create({ ...START, amount: '12.50' }, 4);
    await submit();

    const req = httpMock.expectOne(RECORDS_URL);
    expect(req.request.body.unsettledCellId).toBe(4);
    req.flush(
      { error: { code: 'conflict', message: 'This sheet cell is already settled.' } },
      { status: 409, statusText: 'Conflict' },
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(alertText()).toBe('Error: This sheet cell is already settled.');
    });
  });

  describe("the category's budget", () => {
    it('shows planned, spent and left for the typed category, ignoring case', async () => {
      await create(START, null, BUDGET);

      expect(hint()).toBe('Planned 500.00 UAH · spent 150.00 · left 350.00');
      expect(
        host
          .querySelector('#record-budget-hint [role="progressbar"]')
          ?.getAttribute('aria-valuenow'),
      ).toBe('30');
      expect(control('Category').getAttribute('aria-describedby')).toContain('record-budget-hint');

      await type('Category', 'zz-rent');
      expect(hint()).toBe('No plan for this category; spent 150.00 UAH.');
      await type('Category', 'ZZ-new');
      expect(hint()).toBe('');
      httpMock.expectNone((req) => req.url === '/api/budget');
    });

    it('reads the budget again only when the day changes', async () => {
      await create(START, null, BUDGET);
      const date = control<HTMLInputElement>('Date');
      date.value = '2026-12-20';
      date.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      await answerBudget({ ...BUDGET, month: '2026-12', lines: [] }, '2026-12-20');
      await tick();
      expect(hint()).toBe('');
    });

    it('shows nothing for an income', async () => {
      await create(START, null, BUDGET);
      await type('Direction', 'income');

      expect(hint()).toBe('');
    });

    it('still saves when the budget cannot be read', async () => {
      await create({ ...START, amount: '5' }, null, 'fail');
      expect(hint()).toBe('');
      await submit();

      httpMock.expectOne(RECORDS_URL).flush(aRecord(), { status: 201, statusText: 'Created' });
    });
  });

  it('speaks only Ukrainian in uk mode, a required error included', async () => {
    TestBed.inject(I18n).setLang('uk');
    await create(START, null, BUDGET);
    await submit();

    expect(host.textContent).toContain('Заплановано 500.00 UAH');
    expectNoEnglish(host, ['ZZ-daily', 'ZZ-rent']);
    httpMock.expectNone(RECORDS_URL);
    localStorage.clear();
  });

  describe('the draft kept when the session ends', () => {
    const DRAFT: RecordDraft = {
      occurredOn: '2026-12-01',
      amount: '42.50',
      refund: false,
      currency: 'UAH',
      direction: 'income',
      label: 'ZZ-salary',
      storageId: '',
      block: 'ZZ-income',
      labels: ['ZZ-work'],
      counted: true,
    };

    it('fills the form from a draft saved for the signed-in user', async () => {
      store().save(7, DRAFT);
      await create();

      expect(control<HTMLInputElement>('Amount').value).toBe('42.50');
      expect(control<HTMLInputElement>('Category').value).toBe('ZZ-income');
      expect(host.textContent).toContain('ZZ-work');
    });

    it('keeps the draft on a 401 and drops it on any other error', async () => {
      await create();
      await type('Amount', '5');
      await submit();
      failWith('unauthenticated', 401);
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(alertText()).toBeTruthy();
      });
      expect(store().take(7)?.amount).toBe('5');

      await submit();
      failWith('validation_failed', 400);
      await vi.waitFor(() => expect(alertText()).toBe('Error: x'));
      expect(store().take(7)).toBeUndefined();
    });

    it('keeps no draft for a sheet cell form', async () => {
      store().save(7, DRAFT);
      await create(START, 4);
      expect(control<HTMLInputElement>('Amount').value).toBe('');

      await type('Amount', '5');
      await submit();
      failWith('unauthenticated', 401);
      await tick();
      expect(store().take(7)).toEqual(DRAFT);
    });
  });
});
