import { TestBed } from '@angular/core/testing';
import { I18n, translations } from './i18n';

const SAMPLE = translations({
  en: { title: 'Budget', count: (n: number) => `${n} records` },
  uk: { title: 'Бюджет', count: (n: number) => `${n} записів` },
});

const KEY = 'money-flow.lang';

function freshI18n(): I18n {
  TestBed.resetTestingModule();
  return TestBed.inject(I18n);
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  document.documentElement.lang = '';
});

describe('I18n', () => {
  it('starts in English', () => {
    const i18n = freshI18n();

    expect(i18n.lang()).toBe('en');
    expect(i18n.text(SAMPLE)().title).toBe('Budget');
  });

  it('switches every text and the page language to Ukrainian', () => {
    const i18n = freshI18n();
    const text = i18n.text(SAMPLE);

    i18n.setLang('uk');
    TestBed.tick();

    expect(text().title).toBe('Бюджет');
    expect(text().count(5)).toBe('5 записів');
    expect(document.documentElement.lang).toBe('uk');
  });

  it('remembers the language for the next visit', () => {
    freshI18n().setLang('uk');

    expect(freshI18n().lang()).toBe('uk');
  });

  it('reads an unknown stored language as English', () => {
    localStorage.setItem(KEY, 'xx');

    expect(freshI18n().lang()).toBe('en');
  });

  it('still switches when the storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const i18n = freshI18n();

    i18n.setLang('uk');

    expect(i18n.lang()).toBe('uk');
  });

  it.each([
    [1, 'one'],
    [2, 'few'],
    [5, 'many'],
    [11, 'many'],
    [21, 'one'],
    [22, 'few'],
  ] as const)('picks the Ukrainian plural form for %i', (n, form) => {
    const i18n = freshI18n();
    i18n.setLang('uk');

    expect(i18n.plural(n, { one: 'one', few: 'few', many: 'many', other: 'other' })).toBe(form);
  });

  it('picks the English plural forms', () => {
    const i18n = freshI18n();
    const forms = { one: 'record', few: 'records', many: 'records', other: 'records' };

    expect([i18n.plural(1, forms), i18n.plural(2, forms)]).toEqual(['record', 'records']);
  });
});

describe('translations', () => {
  it('refuses a Ukrainian table that misses or adds a key, or changes a type', () => {
    // @ts-expect-error - the Ukrainian table misses 'b'.
    translations({ en: { a: 'A', b: 'B' }, uk: { a: 'А' } });
    // @ts-expect-error - the Ukrainian table adds 'c'.
    translations({ en: { a: 'A' }, uk: { a: 'А', c: 'В' } });
    // @ts-expect-error - a text that takes a number cannot become a plain string.
    translations({ en: { a: (n: number) => `${n}` }, uk: { a: 'А' } });

    expect(translations({ en: { a: 'A' }, uk: { a: 'А' } }).uk.a).toBe('А');
  });
});
