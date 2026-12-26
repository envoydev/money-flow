import { describe, expect, it } from 'vitest';
import { aCategory } from '../../../testing/api-fixtures';
import { CORE_MESSAGES } from '../core.messages';
import type { Category } from '../api/api-types';
import {
  NO_TRANSLATED_NAMES,
  type NameTexts,
  categoryTitle,
  categoryFromText,
  categoryText,
  isSharedTitle,
  nameWithUkrainian,
  withoutSavings,
} from './category-text';

const UK: NameTexts = { ...CORE_MESSAGES.uk, translated: NO_TRANSLATED_NAMES };

function translated(categories: readonly Category[]): NameTexts {
  const names = categories.flatMap(({ name, nameUk }) =>
    nameUk === null ? [] : [[name, nameUk] as const],
  );
  return { ...UK, translated: { lang: 'uk', categories: new Map(names), labels: new Map() } };
}

describe('categoryTitle', () => {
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
    expect(categoryTitle(name)).toBe(title);
  });
});

describe('categoryTitle in Ukrainian', () => {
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
    expect(categoryTitle(name, UK)).toBe(title);
  });
});

describe('a category with a Ukrainian name', () => {
  const car = aCategory('pot:ZZ-Car', 'pot', null, 'ЗЗ-Авто');
  const daily = aCategory('daily', 'sheet', null, 'ЗЗ-Щодня');

  it('is shown by it, in place of its own title', () => {
    expect(categoryTitle('pot:ZZ-Car', translated([car]))).toBe('ЗЗ-Авто');
    expect(categoryTitle('daily', translated([daily]))).toBe('ЗЗ-Щодня');
    expect(categoryTitle('pot:ZZ-Home', translated([car]))).toBe('ZZ-Home');
  });

  it('is read back from it, in any case', () => {
    const texts = translated([car, daily]);

    expect(categoryText('pot:ZZ-Car', [car, daily], texts)).toBe('ЗЗ-Авто');
    expect(categoryFromText(' зз-авто ', [car, daily], texts)).toBe('pot:ZZ-Car');
    expect(categoryFromText('ЗЗ-Щодня', [car, daily], texts)).toBe('daily');
  });

  it.each<[string, readonly Category[]]>([
    [
      'two lists of money set aside',
      [aCategory('pot:ZZ-a', 'pot', null, 'ЗЗ'), aCategory('pot:ZZ-b', 'pot', null, 'ЗЗ')],
    ],
    [
      'a saving and a list',
      [aCategory('savings:ZZ-a', 'savings', null, 'ЗЗ'), aCategory('pot:ZZ-a', 'pot', null, 'ЗЗ')],
    ],
    [
      'two savings',
      [
        aCategory('savings:ZZ-a', 'savings', null, 'ЗЗ'),
        aCategory('savings:ZZ-b', 'savings', null, 'ЗЗ'),
      ],
    ],
    [
      'two plain categories',
      [aCategory('ZZ-a', 'custom', null, 'ЗЗ'), aCategory('ZZ-b', 'custom', null, 'ЗЗ')],
    ],
    ['a category that is called so', [aCategory('ЗЗ'), aCategory('ZZ-b', 'custom', null, 'ЗЗ')]],
    [
      'a translated category that is called so',
      [aCategory('ЗЗ', 'custom', null, 'ЗЗ-інше'), aCategory('ZZ-b', 'custom', null, 'ЗЗ')],
    ],
    [
      'a list whose own title is so',
      [aCategory('pot:ЗЗ', 'pot'), aCategory('pot:ZZ-b', 'pot', null, 'ЗЗ')],
    ],
  ])('keeps %s with one Ukrainian name apart, and reads each back', (_what, categories) => {
    const texts = translated(categories);
    const shown = categories.map(({ name }) => categoryText(name, categories, texts));

    expect(new Set(shown).size).toBe(categories.length);
    expect(shown.map((text) => categoryFromText(text, categories, texts))).toEqual(
      categories.map(({ name }) => name),
    );
  });

  it('shows the stored title in brackets beside a Ukrainian name that two have', () => {
    const both = [aCategory('ZZ-a', 'custom', null, 'ЗЗ'), aCategory('ZZ-b', 'custom', null, 'ЗЗ')];

    expect(categoryText('ZZ-b', both, translated(both))).toBe('ЗЗ (ZZ-b)');
  });

  it('is found by a text of the other language left in the form', () => {
    expect(categoryFromText('ЗЗ-Авто', [car, daily])).toBe('pot:ZZ-Car');
    expect(categoryFromText('ZZ-Car', [car, daily], translated([car, daily]))).toBe('pot:ZZ-Car');
  });

  it('is read back from its Ukrainian text in the English view', () => {
    const machine = aCategory('pot:ЗЗ-Зразок', 'pot', null, 'ЗЗ-Авто');
    const texts: NameTexts = {
      ...CORE_MESSAGES.en,
      translated: {
        lang: 'en',
        categories: new Map([[machine.name, 'ЗЗ-Авто']]),
        labels: new Map(),
      },
    };

    expect(categoryText(machine.name, [machine, daily], texts)).toBe('ЗЗ-Авто');
    expect(categoryText(daily.name, [machine, daily], texts)).toBe('Everyday');
    expect(categoryFromText('ЗЗ-Авто', [machine, daily], texts)).toBe(machine.name);
  });

  it('is not guessed when two have the typed Ukrainian name', () => {
    const both = [aCategory('ZZ-a', 'custom', null, 'ЗЗ'), aCategory('ZZ-b', 'custom', null, 'ЗЗ')];

    expect(categoryFromText('ЗЗ', both, translated(both))).toBe('ЗЗ');
    expect(nameWithUkrainian('ЗЗ', both)).toBeUndefined();
    expect(nameWithUkrainian(' зз-авто', [car, ...both])).toBe('pot:ZZ-Car');
    expect(nameWithUkrainian('', both)).toBeUndefined();
  });

  it('is shared when two have the typed title and the text tells neither apart', () => {
    const both = [aCategory('ZZ-a', 'custom', null, 'ЗЗ'), aCategory('ZZ-b', 'custom', null, 'ЗЗ')];
    const all = [...both, car, aCategory('pot:ZZ-c', 'pot'), aCategory('savings:ZZ-c', 'savings')];
    const texts = translated(all);

    expect(isSharedTitle(' зз ', all, texts)).toBe(true);
    expect(isSharedTitle('ЗЗ', all)).toBe(true);
    expect(isSharedTitle('ZZ-c', all)).toBe(true);
    for (const text of ['ЗЗ (ZZ-a)', 'ZZ-a', 'ЗЗ-авто', 'ЗЗ-нова', '']) {
      expect(isSharedTitle(text, all, texts)).toBe(false);
    }
  });
});

describe('the text of a category field', () => {
  const names = withoutSavings([
    aCategory('daily', 'sheet'),
    aCategory('pot:Cafe', 'pot'),
    aCategory('pot:Gifts', 'pot'),
    aCategory('Gifts'),
    aCategory('savings:bank', 'savings'),
  ]);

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
    const both = [aCategory('pot:Car', 'pot'), aCategory('savings:Car', 'savings')];
    expect(categoryText('savings:Car', both)).toBe('Car (savings)');
    expect(categoryText('savings:Car', both, UK)).toBe('Car (заощадження)');
    expect(categoryFromText('Car (savings)', both)).toBe('savings:Car');
    expect(categoryText('Gifts', names)).toBe('Gifts');
    expect(categoryFromText('Gifts', names)).toBe('Gifts');
    expect(categoryFromText('pot:Gifts', names)).toBe('pot:Gifts');
  });

  it('tells a saving from a list by its kind, not its name', () => {
    const bank = aCategory('ZZ-Bank', 'savings');
    const list = aCategory('zz-bank', 'pot');

    expect(withoutSavings([list, bank])).toEqual([list]);
    expect(categoryText('ZZ-Bank', [list, bank])).toBe('ZZ-Bank (savings)');
    expect(categoryText('zz-bank', [list, bank])).toBe('zz-bank (spending)');
  });

  it('keeps the plain name of the bare list pot when another category has its title', () => {
    const both = [aCategory('pot', 'pot'), aCategory('pot:Set aside', 'pot')];

    expect(categoryText('pot', both)).toBe('pot');
    expect(categoryText('pot:Set aside', both)).toBe('Set aside (spending)');
  });

  it('never reads a new name as a saving, and keeps an unknown name as it is', () => {
    expect(categoryFromText('bank', names)).toBe('bank');
    expect(categoryText('savings:bank', names)).toBe('savings:bank');
    expect(categoryFromText('New one', names)).toBe('New one');
    expect(categoryText('pot:Gone', names)).toBe('pot:Gone');
    expect(categoryFromText('', names)).toBe('');
  });
});
