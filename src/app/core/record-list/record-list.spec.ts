import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MoneyRecord } from '../api/api-types';
import { aCategory, aLabel, aRecord } from '../../../testing/api-fixtures';
import { knowNames } from '../../../testing/known-names';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../i18n/i18n';
import { RecordsChanged } from '../records-changed';
import { RecordList } from './record-list';

describe('RecordList', () => {
  let fixture: ComponentFixture<RecordList>;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;

  const places = (): string[] =>
    [...root().querySelectorAll('tbody td.account')].map((td) =>
      td.textContent.trim().replace(/\s+/g, ' '),
    );

  async function render(records: MoneyRecord[]): Promise<void> {
    fixture.componentRef.setInput('records', records);
    fixture.componentRef.setInput('exponents', new Map([['USD', 2]]));
    fixture.componentRef.setInput('storageNames', new Map([[3, 'ZZ-bank']]));
    await fixture.whenStable();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    fixture = TestBed.createComponent(RecordList);
  });

  afterEach(() => localStorage.clear());

  it('shows each label as one chip', async () => {
    await render([aRecord({ labels: ['ZZ-food'] })]);

    const chips = root().querySelectorAll('.chip');
    expect(chips).toHaveLength(1);
    expect(chips[0]?.textContent.trim()).toBe('ZZ-food');
  });

  it('shows the Ukrainian names of a category and a label in the Ukrainian view', async () => {
    await knowNames({
      categories: [aCategory('ZZ-Car', 'custom', null, 'ЗЗ-авто')],
      labels: [aLabel('ZZ-fuel', 'ЗЗ-пальне')],
    });
    TestBed.inject(I18n).setLang('uk');

    await render([
      aRecord({ id: 1, category: 'ZZ-Car', labels: ['ZZ-fuel', 'ZZ-new'] }),
      aRecord({ id: 2, category: 'ZZ-Car', note: 'ZZ-note' }),
    ]);

    expect([...root().querySelectorAll('.title')].map((t) => t.textContent.trim())).toEqual([
      'ЗЗ-авто',
      'ZZ-note',
    ]);
    expect(root().querySelector('.category')?.textContent.trim()).toBe('ЗЗ-авто');
    expect([...root().querySelectorAll('.chip')].map((c) => c.textContent.trim())).toEqual([
      'ЗЗ-пальне',
      'ZZ-new',
    ]);
  });

  it('marks a planned record in the future as To pay', async () => {
    await render([aRecord({ direction: 'planned', occurredOn: '2999-01-01' })]);

    expect(root().querySelector('.status')?.textContent.trim()).toBe('To pay');
    expect(root().querySelector('.overdue')).toBeNull();
  });

  it('marks a planned record whose day has passed as Overdue', async () => {
    await render([aRecord({ direction: 'planned', occurredOn: '2020-01-01' })]);

    expect(root().querySelector('.status')?.textContent.trim()).toBe('Overdue');
    expect(root().querySelector('.overdue')).not.toBeNull();
  });

  it('marks a planned record as Overdue once the open tab reaches a later day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 15, 23, 0));
    await render([aRecord({ direction: 'planned', occurredOn: '2026-12-15' })]);
    expect(root().querySelector('.overdue')).toBeNull();

    vi.setSystemTime(new Date(2026, 11, 16, 8, 0));
    TestBed.inject(RecordsChanged).notify();
    await fixture.whenStable();

    expect(root().querySelector('.status')?.textContent.trim()).toBe('Overdue');
    vi.useRealTimers();
  });

  it('shows no status on a record already paid', async () => {
    await render([aRecord({ direction: 'spend' })]);

    expect(root().querySelector('.status')).toBeNull();
  });

  it('says no day when the record has none', async () => {
    await render([aRecord({ occurredOn: null })]);

    expect(root().querySelector('.when')?.textContent.trim()).toBe('no day');
  });

  it('links the row to its transaction page', async () => {
    await render([aRecord({ id: 7 })]);

    expect(root().querySelector('a')?.getAttribute('href')).toBe('/transactions/7');
  });

  it('titles a row by its note, with the category under it', async () => {
    await render([aRecord({ id: 1, note: 'ZZ-note', category: 'daily' })]);

    expect(root().querySelector('.title')?.textContent.trim()).toBe('ZZ-note');
    expect(root().querySelector('.category')?.textContent.trim()).toBe('Everyday');
  });

  it('titles a row with no note by its category', async () => {
    await render([aRecord({ id: 1, note: null, category: 'daily' })]);

    expect(root().querySelector('.title')?.textContent.trim()).toBe('Everyday');
    expect(root().querySelector('.category')).toBeNull();
  });

  it('reads 1250 minor units with exponent 2 as 12.50, and names the storage', async () => {
    await render([aRecord({ amountMinor: 1250, storageId: 3 })]);

    expect(root().querySelector('.amount')?.textContent.trim()).toBe('12.50 USD');
    expect(root().textContent).toContain('ZZ-bank');
  });

  it('shows the saving a spend was paid from', async () => {
    await render([
      aRecord({ id: 1, category: 'ZZ-food', saving: 'savings:ZZ-car' }),
      aRecord({ id: 2, category: 'savings:ZZ-car', saving: 'savings:ZZ-car' }),
    ]);

    expect(places()).toEqual(['ZZ-car', '']);
  });

  it('says that an account is probable only where no payment proves it', async () => {
    await render([
      aRecord({ id: 1, storageId: 3, storageGuessed: true }),
      aRecord({ id: 2, storageId: 3 }),
    ]);

    expect(places()).toEqual(['ZZ-bank probably', 'ZZ-bank']);
  });

  it('names each record period beside its day when asked', async () => {
    fixture.componentRef.setInput('showPeriod', true);
    await render([aRecord({ periodStart: '2026-10-16', periodEnd: '2026-11-15' })]);

    expect(root().querySelector('.period')?.textContent.trim()).toBe('October 2026');
  });

  it('names each record a deposit or a withdrawal, with its kind below', async () => {
    await render([
      aRecord({ id: 1, direction: 'transfer', amountMinor: -50000 }),
      aRecord({ id: 2, direction: 'transfer', amountMinor: 50000 }),
      aRecord({ id: 3, direction: 'spend', amountMinor: 1250 }),
      aRecord({ id: 4, direction: 'spend', amountMinor: -100 }),
      aRecord({ id: 5, direction: 'transfer', amountMinor: -100, moveId: 9 }),
    ]);

    const texts = (selector: string) =>
      [...root().querySelectorAll(selector)].map((el) => el.textContent.trim());
    expect(texts('.flow')).toEqual(['Withdraw', 'Deposit', 'Withdraw', 'Deposit', 'Withdraw']);
    expect(texts('.kind')).toEqual(['Move', 'Move', 'Spend', 'Refund', 'Move out']);
    expect(texts('.amount')[0]).toBe('500.00 USD');
  });

  it('says which records are not counted', async () => {
    await render([aRecord({ id: 1, counted: false }), aRecord({ id: 2 })]);

    const rows = [...root().querySelectorAll('tbody tr')];
    expect(rows[0]?.textContent).toContain('not counted');
    expect(rows[1]?.textContent).not.toContain('not counted');
  });

  it('says that money came back instead of not counted', async () => {
    await render([aRecord({ id: 1, counted: false, cameBack: true })]);

    const row = root().querySelector('tbody tr');
    expect(row?.textContent).toContain('came back');
    expect(row?.textContent).not.toContain('not counted');
  });

  it('shows every amount with no sign, a spend and an income in their colours', async () => {
    await render([
      aRecord({ id: 1, direction: 'spend', amountMinor: 1250 }),
      aRecord({ id: 2, direction: 'income', amountMinor: 300 }),
      aRecord({ id: 3, direction: 'spend', amountMinor: -100 }),
      aRecord({ id: 4, direction: 'transfer', amountMinor: 500 }),
    ]);

    const amounts = [...root().querySelectorAll('.amount')];
    expect(amounts.map((a) => a.textContent.trim())).toEqual([
      '12.50 USD',
      '3.00 USD',
      '1.00 USD',
      '5.00 USD',
    ]);
    expect(amounts[0]?.classList).toContain('spend-text');
    expect(amounts[1]?.classList).toContain('income-text');
    expect(amounts[3]?.className).not.toMatch(/income-text|spend-text/);
  });

  it('is a table with a header per column', async () => {
    await render([aRecord()]);

    const headers = [...root().querySelectorAll('th[scope="col"]')];
    expect(headers.map((h) => h.textContent.trim())).toEqual([
      'What',
      'Account',
      'Date',
      'Type',
      'Amount',
    ]);
  });

  it('shows the category icon of each row and the plain name of its category', async () => {
    await render([aRecord({ id: 1, note: 'ZZ-note', category: 'pot:Cafe' })]);

    expect(root().querySelector('.icon-circle app-icon')).not.toBeNull();
    expect(root().querySelector('.category')?.textContent.trim()).toBe('Cafe');
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await render([
      aRecord({ id: 1, direction: 'planned', occurredOn: null, labels: ['ZZ-food'] }),
      aRecord({ id: 2, direction: 'spend', amountMinor: -100, storageId: 3, category: 'daily' }),
      aRecord({ id: 3, moveId: 4, direction: 'transfer', amountMinor: -100, counted: false }),
      aRecord({ id: 4, storageId: 3, storageGuessed: true }),
    ]);

    expect(root().textContent).toContain('ймовірно');
    expect(root().textContent).toContain('без дня');
    expect(root().textContent).toContain('не враховано');
    expectNoEnglish(root(), ['ZZ-food', 'ZZ-bank']);
  });

  it('has no Delete button', async () => {
    await render([aRecord()]);

    expect(root().querySelectorAll('button')).toHaveLength(0);
  });
});
