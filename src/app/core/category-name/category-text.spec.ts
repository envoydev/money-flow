import { describe, expect, it } from 'vitest';
import { CORE_MESSAGES } from '../core.messages';
import { blockTitle, categoryFromText, categoryText, withoutSavings } from './category-text';

const UK = CORE_MESSAGES.uk;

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
