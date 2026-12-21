import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { PeriodList } from '../../core/api/api-types';
import { BudgetApi, type Budget } from '../../core/api/budget-api';
import { CURRENCIES, aCell, aPeriod, aRecord, aUser } from '../../../testing/api-fixtures';
import { Session } from '../../core/auth/session';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { RecordPage } from './record-page';

@Component({ template: '' })
class Blank {}

const LIST: PeriodList = {
  periods: [
    aPeriod({ start: '2026-11-16', end: '2026-12-15' }),
    aPeriod({ start: '2026-10-16', end: '2026-11-15' }),
  ],
  current: { start: '2026-11-16', end: '2026-12-15' },
};
const NAMES = { blocks: ['ZZ-daily', 'ZZ-rent'], labels: ['ZZ-food'] };
const NO_BUDGET: Budget = {
  month: '2026-11',
  period: { start: '2026-11-16', end: '2026-12-15' },
  lines: [],
};
/** The form's budget hint has its own spec; this page's specs answer it with no lines at once. */
const budgetApi: Pick<BudgetApi, 'forDay'> = { forDay: () => Promise.resolve(NO_BUDGET) };

describe('RecordPage', () => {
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

  async function open(path: string): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(path);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: [] });
    await answer('/api/names', NAMES);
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

  async function addLabel(value: string): Promise<void> {
    await type('record-labels', value);
    field('record-labels').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }),
    );
    await settle();
  }

  async function submit(): Promise<void> {
    root()
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: BudgetApi, useValue: budgetApi },
        provideRouter([
          { path: 'records/new', component: RecordPage },
          { path: 'records/:id', component: RecordPage },
          { path: 'block/:name', component: Blank },
          { path: 'unsettled', component: Blank },
        ]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(Session).signIn(aUser({ id: 7 }));
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  describe('a new record', () => {
    async function openNew(path: string): Promise<void> {
      await open(path);
      await answer('/api/periods?today=2026-12-07', LIST);
      await settle();
    }

    it('dates the form today in the current period when no period is given', async () => {
      await openNew('/records/new');

      expect(field<HTMLInputElement>('record-date').value).toBe('2026-12-07');
    });

    it('dates the form at the start of a past period', async () => {
      await openNew('/records/new?period=2026-10-16&block=ZZ-rent');

      expect(field<HTMLInputElement>('record-date').value).toBe('2026-10-16');
      expect(field<HTMLInputElement>('record-block').value).toBe('ZZ-rent');
    });

    it('fills the block suggestions from the names', async () => {
      await openNew('/records/new');

      const options = Array.from(root().querySelectorAll('#record-block-names option'));
      expect(options.map((o) => o.getAttribute('value'))).toEqual(['ZZ-daily', 'ZZ-rent']);
    });

    it('posts the block and the label, then opens the block of the new record', async () => {
      await openNew('/records/new?period=2026-11-16');
      await type('record-amount', '5');
      await type('record-block', 'ZZ-daily');
      await addLabel('ZZ-food');
      await submit();

      const req = http.expectOne('/api/records');
      expect(req.request.body).toMatchObject({ category: 'ZZ-daily', labels: ['ZZ-food'] });
      req.flush(aRecord({ category: 'ZZ-daily', periodStart: '2026-11-16' }), {
        status: 201,
        statusText: 'Created',
      });

      await vi.waitFor(() => expect(url()).toBe('/block/ZZ-daily?period=2026-11-16'));
    });
  });

  describe('a sheet cell', () => {
    it('shows the cell, prefills its amount, posts its id and goes back to the cells', async () => {
      await open('/records/new?cell=4');
      await answer('/api/unsettled/4', aCell({ id: 4, seen: '12.50', periodStart: '2026-10-16' }));
      await settle();

      expect(root().textContent).toContain('ZZ-november.xlsx');
      expect(root().textContent).toContain('ZZ-question');
      expect(field<HTMLInputElement>('record-amount').value).toBe('12.50');
      expect(field<HTMLInputElement>('record-date').value).toBe('2026-10-16');

      await submit();
      const req = http.expectOne('/api/records');
      expect(req.request.body.unsettledCellId).toBe(4);
      req.flush(aRecord({ unsettledCellId: 4 }), { status: 201, statusText: 'Created' });

      await vi.waitFor(() => expect(url()).toBe('/unsettled'));
    });

    it('leaves the amount empty when what was seen is no amount, and dates a cell with no period today', async () => {
      await open('/records/new?cell=4');
      await answer(
        '/api/unsettled/4',
        aCell({ id: 4, seen: 'ZZ-text', periodStart: null, periodEnd: null }),
      );
      await settle();

      expect(field<HTMLInputElement>('record-amount').value).toBe('');
      expect(field<HTMLInputElement>('record-date').value).toBe('2026-12-07');
    });

    it('speaks only Ukrainian in uk mode', async () => {
      TestBed.inject(I18n).setLang('uk');
      await open('/records/new?cell=4');
      await answer('/api/unsettled/4', aCell({ id: 4, seen: null }));
      await settle();

      expect(root().querySelector('h1')?.textContent.trim()).toBe('Записати клітинку таблиці');
      expectNoEnglish(root(), ['ZZ-november.xlsx', 'ZZ-sheet', 'ZZ-question', 'JPY']);
    });
  });

  it('says there is no such record for an id that is not a number', async () => {
    await open('/records/abc');
    await settle();

    expect(root().querySelector('[role="alert"]')?.textContent).toContain('No such record.');
  });

  describe('an existing record', () => {
    const RECORD = aRecord({
      id: 7,
      category: 'ZZ-daily',
      labels: ['ZZ-food'],
      periodStart: '2026-11-16',
      currency: 'UAH',
      amountMinor: 1250,
    });

    async function openRecord(record = RECORD): Promise<void> {
      await open('/records/7');
      await answer('/api/records/7', record);
      await settle();
    }

    it('shows the amount read-only and sends a block change with the same labels', async () => {
      await openRecord();

      expect(root().textContent).toContain('12.50');
      expect(root().querySelector('#record-amount')).toBeNull();

      await type('record-edit-block', 'ZZ-rent');
      root()
        .querySelector('form')
        ?.dispatchEvent(new Event('submit', { cancelable: true }));
      await settle();

      const req = http.expectOne('/api/records/7');
      expect(req.request.method).toBe('PATCH');
      expect(req.request.body).toEqual({
        category: 'ZZ-rent',
        labels: ['ZZ-food'],
        counted: true,
      });
      req.flush({ ...RECORD, category: 'ZZ-rent' });

      await vi.waitFor(() => expect(url()).toBe('/block/ZZ-rent?period=2026-11-16'));
    });

    it('shows a transfer out as a withdrawal with no minus, and its kind below', async () => {
      await openRecord({ ...RECORD, direction: 'transfer', amountMinor: -50000, currency: 'USD' });

      const facts = root().querySelector('dl.facts')?.textContent ?? '';
      expect(root().querySelector('.amount')?.textContent.trim()).toBe('500.00 USD');
      expect(root().querySelector('.flow')?.textContent.trim()).toBe('Withdraw');
      expect(root().querySelector('.kind')?.textContent.trim()).toBe('Transfer');
      expect(facts).not.toContain('-500');
    });

    it('saves a record as not counted when its box is cleared', async () => {
      await openRecord();
      const box = field<HTMLInputElement>('record-edit-counted-input');
      expect(box.checked).toBe(true);

      box.click();
      await settle();
      await submit();

      const req = http.expectOne('/api/records/7');
      expect(req.request.body).toMatchObject({ counted: false });
      req.flush({ ...RECORD, counted: false });
      await vi.waitFor(() => expect(url()).toBe('/block/ZZ-daily?period=2026-11-16'));
    });

    it('starts with a clear box for a record that is not counted', async () => {
      await openRecord({ ...RECORD, counted: false });

      expect(field<HTMLInputElement>('record-edit-counted-input').checked).toBe(false);
    });

    it('deletes after the confirm and opens the block page', async () => {
      await openRecord();

      button('Delete')?.click();
      await settle();
      expect(root().textContent).toContain('Delete this record?');
      button('Yes, delete')?.click();
      await settle();

      const req = http.expectOne('/api/records/7');
      expect(req.request.method).toBe('DELETE');
      req.flush(null, { status: 204, statusText: 'No Content' });

      await vi.waitFor(() => expect(url()).toBe('/block/ZZ-daily?period=2026-11-16'));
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

      expect(root().textContent).toContain('This changes both sides of the move.');

      button('Delete')?.click();
      await settle();

      expect(root().textContent).toContain('Delete this move (both sides)?');
    });

    it('shows the facts as a card and Delete as a danger button', async () => {
      await openRecord();

      expect(root().querySelector('dl.facts.card')).not.toBeNull();
      expect(button('Delete')?.classList).toContain('danger');
    });

    it('speaks only Ukrainian in uk mode, the delete confirm included', async () => {
      TestBed.inject(I18n).setLang('uk');
      await openRecord();

      expect(root().querySelector('h1')?.textContent.trim()).toBe('Запис');
      expectNoEnglish(root(), ['ZZ-daily', 'ZZ-food']);
      button('Видалити')?.click();
      await settle();
      expect(root().textContent).toContain('Видалити цей запис?');
      expectNoEnglish(root(), ['ZZ-daily', 'ZZ-food']);
    });
  });
});
