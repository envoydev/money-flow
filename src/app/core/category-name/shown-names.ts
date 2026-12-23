import { Injectable, computed, inject } from '@angular/core';
import { NamesApi } from '../api/names-api';
import { CORE_MESSAGES } from '../core.messages';
import { I18n, type Lang } from '../i18n/i18n';
import { NO_TRANSLATED_NAMES, type NameTexts, type TranslatedNames } from './category-text';

/** The texts that name a category or a label in the current language. */
@Injectable({ providedIn: 'root' })
export class ShownNames {
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #names = inject(NamesApi).latest;

  readonly #translated = computed<TranslatedNames>(() => {
    const lang = this.#i18n.lang();
    const names = this.#names();
    if (names === undefined) return { ...NO_TRANSLATED_NAMES, lang };
    return {
      lang,
      categories: ukrainianNames(names.categories, lang),
      labels: ukrainianNames(names.labels, lang),
    };
  });

  readonly texts = computed<NameTexts>(() => ({
    ...this.#core(),
    translated: this.#translated(),
  }));
}

const CYRILLIC = /\p{Script=Cyrillic}/u;

function ukrainianNames(
  items: readonly { readonly name: string; readonly nameUk: string | null }[],
  lang: Lang,
): ReadonlyMap<string, string> {
  return new Map(
    items.flatMap(({ name, nameUk }) =>
      nameUk !== null && (lang === 'uk' || CYRILLIC.test(name)) ? [[name, nameUk] as const] : [],
    ),
  );
}
