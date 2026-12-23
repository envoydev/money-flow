import type { Label } from '../api/api-types';
import { type NameTexts, nameWithUkrainian, sameText } from './category-text';

/** The Ukrainian name where the view shows one, else the stored name. */
export function labelTitle(name: string, m: NameTexts): string {
  return m.translated.labels.get(name) ?? name;
}

/** The text a field shows for a stored label: its title, told apart where `labels` holds two with that title. */
export function labelText(name: string, labels: readonly Label[], m: NameTexts): string {
  const title = labelTitle(name, m);
  if (!m.translated.labels.has(name)) return title;
  const clash = labels.some(
    (other) =>
      other.name !== name &&
      (sameText(labelTitle(other.name, m), title) || sameText(other.name, title)),
  );
  return clash ? `${title} (${name})` : title;
}

/** The stored name behind a typed text; a text that names no label is a new one. */
export function labelFromText(text: string, labels: readonly Label[], m: NameTexts): string {
  const typed = text.trim();
  const names = labels.map(({ name }) => name);
  return (
    names.find((name) => sameText(name, typed)) ??
    names.find((name) => sameText(labelText(name, labels, m), typed)) ??
    nameWithUkrainian(typed, labels) ??
    typed
  );
}

/** Whether two or more labels have the typed Ukrainian name, so the text names none of them. */
export function isSharedLabel(text: string, labels: readonly Label[], m: NameTexts): boolean {
  const typed = text.trim();
  const stored = labelFromText(typed, labels, m);
  return (
    typed !== '' &&
    !labels.some(({ name }) => name === stored) &&
    labels.some(({ nameUk }) => sameText(nameUk ?? '', typed))
  );
}

export interface LabelOption {
  readonly value: string;
  readonly title: string;
}

/** The labels to pick from; the server orders them by the stored name, which the titles of the Ukrainian view do not follow. */
export function labelOptions(labels: readonly Label[], m: NameTexts): readonly LabelOption[] {
  const options = labels.map(({ name }) => ({ value: name, title: labelText(name, labels, m) }));
  return m.translated.lang === 'uk'
    ? options.sort((a, b) => a.title.localeCompare(b.title, 'uk'))
    : options;
}
