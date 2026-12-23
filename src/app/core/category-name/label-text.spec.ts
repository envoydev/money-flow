import { describe, expect, it } from 'vitest';
import { aLabel } from '../../../testing/api-fixtures';
import type { Label } from '../api/api-types';
import { CORE_MESSAGES } from '../core.messages';
import { NO_TRANSLATED_NAMES, type NameTexts } from './category-text';
import { isSharedLabel, labelFromText, labelOptions, labelText, labelTitle } from './label-text';

const EN: NameTexts = { ...CORE_MESSAGES.en, translated: NO_TRANSLATED_NAMES };

function ukrainian(labels: readonly Label[]): NameTexts {
  const names = labels.flatMap(({ name, nameUk }) =>
    nameUk === null ? [] : [[name, nameUk] as const],
  );
  return {
    ...CORE_MESSAGES.uk,
    translated: { lang: 'uk', categories: new Map(), labels: new Map(names) },
  };
}

/** The English view, where one label has a Cyrillic stored name. */
const EN_WITH_ONE: NameTexts = {
  ...CORE_MESSAGES.en,
  translated: {
    lang: 'en',
    categories: new Map(),
    labels: new Map([['ЗЗ-бензин', 'ЗЗ-пальне']]),
  },
};

describe('the text of a label', () => {
  const fuel = aLabel('ZZ-fuel', 'ЗЗ-пальне');
  const rent = aLabel('ZZ-rent');

  it('is its Ukrainian name in the Ukrainian view only', () => {
    expect(labelTitle('ZZ-fuel', ukrainian([fuel]))).toBe('ЗЗ-пальне');
    expect(labelTitle('ZZ-rent', ukrainian([fuel, rent]))).toBe('ZZ-rent');
    expect(labelTitle('ZZ-fuel', EN)).toBe('ZZ-fuel');
  });

  it('is read back as the stored name, in any case', () => {
    const labels = [fuel, rent];

    expect(labelText('ZZ-fuel', labels, ukrainian(labels))).toBe('ЗЗ-пальне');
    expect(labelFromText(' ЗЗ-Пальне ', labels, ukrainian(labels))).toBe('ZZ-fuel');
    expect(labelFromText('ЗЗ-пальне', labels, EN)).toBe('ZZ-fuel');
  });

  it('reads a Ukrainian text back in the English view', () => {
    const labels = [aLabel('ЗЗ-бензин', 'ЗЗ-пальне'), rent];

    expect(labelText('ЗЗ-бензин', labels, EN_WITH_ONE)).toBe('ЗЗ-пальне');
    expect(labelFromText('ЗЗ-пальне', labels, EN_WITH_ONE)).toBe('ЗЗ-бензин');
  });

  it('leaves a new name as it was typed, and gives a known one its stored spelling', () => {
    expect(labelFromText('ZZ-new', [fuel], ukrainian([fuel]))).toBe('ZZ-new');
    expect(labelFromText('zz-FUEL', [fuel], ukrainian([fuel]))).toBe('ZZ-fuel');
  });

  it('is shared when two have the typed Ukrainian name', () => {
    const labels = [aLabel('ZZ-a', 'ЗЗ'), aLabel('ZZ-b', 'ЗЗ'), fuel];

    expect(isSharedLabel(' зз ', labels, ukrainian(labels))).toBe(true);
    for (const text of ['ЗЗ (ZZ-a)', 'ZZ-a', 'ЗЗ-пальне', 'ЗЗ-нова', '']) {
      expect(isSharedLabel(text, labels, ukrainian(labels))).toBe(false);
    }
  });

  it.each<[string, readonly Label[]]>([
    ['two labels with one Ukrainian name', [aLabel('ZZ-a', 'ЗЗ'), aLabel('ZZ-b', 'ЗЗ')]],
    [
      'a label that is called as the Ukrainian name of another',
      [aLabel('ЗЗ'), aLabel('ZZ-b', 'ЗЗ')],
    ],
    ['a translated one that is called so', [aLabel('ЗЗ', 'ЗЗ-інше'), aLabel('ZZ-b', 'ЗЗ')]],
  ])('keeps %s apart, and reads each back', (_what, labels) => {
    const texts = ukrainian(labels);
    const shown = labels.map(({ name }) => labelText(name, labels, texts));

    expect(new Set(shown).size).toBe(labels.length);
    expect(shown.map((text) => labelFromText(text, labels, texts))).toEqual(
      labels.map(({ name }) => name),
    );
    expect(labelText('ZZ-b', labels, texts)).toBe('ЗЗ (ZZ-b)');
  });
});

describe('the options of a label list', () => {
  const labels = [aLabel('ZZ-a', 'Їжа'), aLabel('ZZ-b', 'Авто'), aLabel('ZZ-c', 'Яблука')];

  it('are in Ukrainian order in the Ukrainian view', () => {
    expect(labelOptions(labels, ukrainian(labels))).toEqual([
      { value: 'ZZ-b', title: 'Авто' },
      { value: 'ZZ-a', title: 'Їжа' },
      { value: 'ZZ-c', title: 'Яблука' },
    ]);
  });

  it("are in the server's order in the English view", () => {
    expect(labelOptions([...labels].reverse(), EN).map(({ title }) => title)).toEqual([
      'ZZ-c',
      'ZZ-b',
      'ZZ-a',
    ]);
  });

  it('keep that order in the English view when one is shown in Ukrainian', () => {
    const mixed = [aLabel('ZZ-c'), aLabel('ЗЗ-бензин', 'ЗЗ-пальне'), aLabel('ZZ-a')];

    expect(labelOptions(mixed, EN_WITH_ONE).map(({ title }) => title)).toEqual([
      'ZZ-c',
      'ЗЗ-пальне',
      'ZZ-a',
    ]);
  });
});
