import { DOCUMENT, computed, effect, inject, Injectable, type Signal, signal } from '@angular/core';

export type Lang = 'en' | 'uk';

export const LANGS: readonly Lang[] = ['en', 'uk'];

export interface PluralForms {
  readonly one: string;
  readonly few: string;
  readonly many: string;
  readonly other: string;
}

type Text =
  string | readonly string[] | Readonly<Record<string, string>> | ((...args: never[]) => string);

/** The Ukrainian table must carry exactly the English keys with the same types. */
export type SameShape<T> = { readonly [K in keyof T]: T[K] };

export interface Translations<T> {
  readonly en: SameShape<T>;
  readonly uk: SameShape<T>;
}

export function translations<T extends Record<keyof T, Text>>(table: {
  en: T;
  uk: NoInfer<SameShape<T>>;
}): Translations<T> {
  return table;
}

const STORAGE_KEY = 'money-flow.lang';

function isLang(value: unknown): value is Lang {
  return value === 'en' || value === 'uk';
}

function storedLang(): Lang {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isLang(stored) ? stored : 'en';
  } catch {
    return 'en';
  }
}

@Injectable({ providedIn: 'root' })
export class I18n {
  readonly #lang = signal<Lang>(storedLang());
  readonly #document = inject(DOCUMENT);

  readonly lang = this.#lang.asReadonly();

  constructor() {
    effect(() => {
      this.#document.documentElement.lang = this.#lang();
    });
  }

  setLang(lang: Lang): void {
    this.#lang.set(lang);
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // A blocked storage keeps the choice for this visit only.
    }
  }

  text<T>(table: Translations<T>): Signal<SameShape<T>> {
    return computed(() => table[this.#lang()]);
  }

  plural(n: number, forms: PluralForms): string {
    const form = new Intl.PluralRules(this.#lang()).select(n);
    return form === 'one' || form === 'few' || form === 'many' ? forms[form] : forms.other;
  }
}
