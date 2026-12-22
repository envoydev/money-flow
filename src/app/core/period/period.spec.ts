import { describe, expect, it } from 'vitest';
import { CORE_MESSAGES } from '../core.messages';
import {
  blockTitle,
  categoryFromText,
  categoryText,
  periodForMonth,
  periodRange,
  periodTitle,
  selectedStart,
  withoutSavings,
} from './period';

const UK = CORE_MESSAGES.uk;

const periods = [
  { start: '2026-04-16', end: '2026-05-15', records: 3 },
  { start: '2026-03-16', end: '2026-04-15', records: 2 },
  { start: '2026-02-16', end: '2026-03-15', records: 1 },
];

describe('period names', () => {
  it('names a period by its start month', () => {
    expect(periodTitle('2026-10-16')).toBe('October 2026');
    expect(periodTitle('2026-12-16')).toBe('December 2026');
  });

  it('reads the range as start day and month to end day and month', () => {
    expect(periodRange('2026-10-16', '2026-11-15')).toBe('16 Oct - 15 Nov');
    expect(periodRange('2026-12-16', '2027-01-15')).toBe('16 Dec - 15 Jan');
  });

  it('names a period and its range in Ukrainian', () => {
    expect(periodTitle('2026-11-16', UK)).toBe('Листопад 2026');
    expect(periodRange('2026-11-16', '2026-12-15', UK)).toBe('16 лист. - 15 груд.');
  });
});

describe('periodForMonth', () => {
  it('finds the period that starts in the month', () => {
    expect(periodForMonth(periods, '2026-03')?.start).toBe('2026-03-16');
  });

  it('finds nothing for a month where no period starts', () => {
    expect(periodForMonth(periods, '2026-07')).toBeUndefined();
  });
});

const LIST = { periods, current: { start: '2026-04-16', end: '2026-05-15' } };

describe('selectedStart', () => {
  it('takes a real ?period day as it is, even before the list loads', () => {
    expect(selectedStart({ period: '2026-03-16' }, undefined)).toBe('2026-03-16');
  });

  it('opens the current period with no query and waits for the list', () => {
    expect(selectedStart({}, LIST)).toBe('2026-04-16');
    expect(selectedStart({}, undefined)).toBeUndefined();
  });

  it('opens the period that starts in ?month, else the current one', () => {
    expect(selectedStart({ month: '2026-03' }, LIST)).toBe('2026-03-16');
    expect(selectedStart({ month: '2025-01' }, LIST)).toBe('2026-04-16');
  });

  it('ignores a malformed ?period', () => {
    expect(selectedStart({ period: '2026-13-01' }, LIST)).toBe('2026-04-16');
  });
});

describe('blockTitle', () => {
  it.each([
    ['income', 'Income'],
    ['carry_over', 'Left from last period'],
    ['daily', 'Everyday'],
    ['mandatory', 'Fixed bills'],
    ['planned', 'Planned buys'],
    ['cash_ledger', 'Old cash book'],
    ['pot', 'Set aside'],
    ['pot:Cafe', 'Cafe'],
    ['savings:Bank', 'Bank'],
    ['ZZ-custom', 'ZZ-custom'],
    [null, 'No category'],
  ])('names %s as %s', (name, title) => {
    expect(blockTitle(name)).toBe(title);
  });
});

describe('blockTitle in Ukrainian', () => {
  it.each([
    ['daily', 'Щоденні витрати'],
    ['mandatory', 'Обовʼязкові платежі'],
    ['planned', 'Заплановані покупки'],
    ['cash_ledger', 'Стара книга готівки'],
    ['carry_over', 'Залишок з минулого періоду'],
    ['pot', 'Відкладене'],
    ['pot:ЗЗ-скриня', 'ЗЗ-скриня'],
    ['savings:Банк', 'Банк'],
    ['ZZ-custom', 'ZZ-custom'],
    [null, 'Без категорії'],
  ])('names %s as %s', (name, title) => {
    expect(blockTitle(name, UK)).toBe(title);
  });
});

describe('the text of a category field', () => {
  const names = withoutSavings(['daily', 'pot:Cafe', 'pot:Gifts', 'Gifts', 'savings:bank']);

  it('shows the title and reads it back as the stored name, in any case', () => {
    expect(categoryText('daily', names)).toBe('Everyday');
    expect(categoryFromText(' everyday ', names)).toBe('daily');
    expect(categoryText('pot:Cafe', names)).toBe('Cafe');
    expect(categoryFromText('Cafe', names)).toBe('pot:Cafe');
    expect(categoryText('daily', names, UK)).toBe('Щоденні витрати');
    expect(categoryFromText('Щоденні витрати', names, UK)).toBe('daily');
  });

  it('tells two categories with one title apart in plain words', () => {
    expect(categoryText('pot:Gifts', names)).toBe('Gifts (spending)');
    expect(categoryText('pot:Gifts', names, UK)).toBe('Gifts (витрати)');
    expect(categoryFromText('gifts (spending)', names)).toBe('pot:Gifts');
    const both = ['pot:Car', 'savings:Car'];
    expect(categoryText('savings:Car', both)).toBe('Car (savings)');
    expect(categoryText('savings:Car', both, UK)).toBe('Car (заощадження)');
    expect(categoryFromText('Car (savings)', both)).toBe('savings:Car');
    expect(categoryText('Gifts', names)).toBe('Gifts');
    expect(categoryFromText('Gifts', names)).toBe('Gifts');
    expect(categoryFromText('pot:Gifts', names)).toBe('pot:Gifts');
  });

  it('never reads a new name as a saving, and keeps an unknown name as it is', () => {
    expect(categoryFromText('bank', names)).toBe('bank');
    expect(categoryText('savings:bank', names)).toBe('savings:bank');
    expect(categoryFromText('New one', names)).toBe('New one');
    expect(categoryText('pot:Gone', names)).toBe('pot:Gone');
    expect(categoryFromText('', names)).toBe('');
  });
});
