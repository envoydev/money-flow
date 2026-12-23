import type { Category } from '../api/api-types';
import { CORE_EN, type CoreMessages } from '../core.messages';
import type { Lang } from '../i18n/i18n';

/** The Ukrainian names to show, by the stored name; the English view holds only those of Cyrillic names. */
export interface TranslatedNames {
  readonly lang: Lang;
  readonly categories: ReadonlyMap<string, string>;
  readonly labels: ReadonlyMap<string, string>;
}

/** The app's own texts plus the names the user translated. */
export type NameTexts = CoreMessages & { readonly translated: TranslatedNames };

export const NO_TRANSLATED_NAMES: TranslatedNames = {
  lang: 'en',
  categories: new Map(),
  labels: new Map(),
};

const TEXTS_EN: NameTexts = { ...CORE_EN, translated: NO_TRANSLATED_NAMES };

const SAVINGS_PREFIX = 'savings:';
/** The most characters in a category name, a label or a Ukrainian name. */
export const MAX_NAME = 60;
/** The name of a saving takes its prefix first. */
export const SAVING_TITLE_MAX = MAX_NAME - SAVINGS_PREFIX.length;

/** The stored name of a new saving with this title. */
export function savingName(title: string): string {
  return `${SAVINGS_PREFIX}${title}`;
}

/** The Ukrainian name where the view shows one, else the category's own title. */
export function categoryTitle(name: string | null, m: NameTexts = TEXTS_EN): string {
  if (name === null) return m.noCategory;
  return m.translated.categories.get(name) ?? ownTitle(name, m);
}

/** The title with no Ukrainian name of the user in it. */
export function ownTitle(name: string, m: NameTexts): string {
  const [kind, rest] = name.split(/:(.*)/s);
  if ((kind === 'pot' || kind === 'savings') && rest !== undefined) return rest;
  const sheet = Object.entries(m.sheetTitles).find(([key]) => key === name)?.[1];
  if (sheet) return sheet;
  return /^[a-z]+$/.test(name) ? `${name[0]?.toUpperCase() ?? ''}${name.slice(1)}` : name;
}

/** The categories a spend can use: a saving is filled by a move. */
export function withoutSavings(categories: readonly Category[]): Category[] {
  return categories.filter(({ kind }) => kind !== 'savings');
}

/** A list of money set aside that has a title of its own; the old workbooks also name one just `pot`. */
export function isTitledPot({ name, kind }: Category): boolean {
  return kind === 'pot' && name !== 'pot';
}

/** The text a field shows for a stored category: its title, told apart where `categories` holds two with that title. */
export function categoryText(
  name: string,
  categories: readonly Category[],
  m: NameTexts = TEXTS_EN,
): string {
  const category = categories.find((other) => other.name === name);
  if (category === undefined) return name;
  const title = categoryTitle(name, m);
  const clashes = categories.filter(
    (other) =>
      other !== category &&
      (sameText(categoryTitle(other.name, m), title) || sameText(other.name, title)),
  );
  if (clashes.length === 0) return title;
  const translated = m.translated.categories.has(name);
  const group = textGroup(category);
  if (group === 'other') return translated ? `${title} (${name})` : name;
  const sameGroup = clashes.some((other) => textGroup(other) === group);
  const told = translated && sameGroup ? `${title} (${ownTitle(name, m)})` : title;
  return group === 'pot' ? m.asSpending(told) : m.asSaving(told);
}

function textGroup(category: Category): 'pot' | 'saving' | 'other' {
  if (isTitledPot(category)) return 'pot';
  return category.kind === 'savings' ? 'saving' : 'other';
}

/** The stored name behind a typed text; a text that names no category is a new one. */
export function categoryFromText(
  text: string,
  categories: readonly Category[],
  m: NameTexts = TEXTS_EN,
): string {
  const typed = text.trim();
  const names = categories.map((category) => category.name);
  return (
    names.find((name) => sameText(name, typed)) ??
    names.find((name) => sameText(categoryText(name, categories, m), typed)) ??
    nameWithUkrainian(typed, categories) ??
    onlyOne(names.filter((name) => sameText(ownTitle(name, m), typed))) ??
    typed
  );
}

/** Whether two or more categories have the typed title, so the text names none of them. */
export function isSharedTitle(
  text: string,
  categories: readonly Category[],
  m: NameTexts = TEXTS_EN,
): boolean {
  const typed = text.trim();
  const stored = categoryFromText(typed, categories, m);
  return (
    typed !== '' &&
    !categories.some(({ name }) => name === stored) &&
    categories.some(
      ({ name, nameUk }) => sameText(nameUk ?? '', typed) || sameText(ownTitle(name, m), typed),
    )
  );
}

/** The stored name of the one item with this Ukrainian name, in any case. */
export function nameWithUkrainian(
  typed: string,
  items: readonly { readonly name: string; readonly nameUk: string | null }[],
): string | undefined {
  const text = typed.trim();
  return onlyOne(
    items.filter(({ nameUk }) => nameUk !== null && sameText(nameUk, text)).map(({ name }) => name),
  );
}

function onlyOne(names: readonly string[]): string | undefined {
  return names.length === 1 ? names[0] : undefined;
}

export function sameText(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
