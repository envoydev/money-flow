import { Injectable, computed, inject } from '@angular/core';
import { NamesApi } from '../api/names-api';
import { CORE_MESSAGES } from '../core.messages';
import { I18n } from '../i18n/i18n';
import { NO_TRANSLATED_NAMES, type NameTexts } from './category-text';

/** The texts that name a category or a label in the current language. */
@Injectable({ providedIn: 'root' })
export class ShownNames {
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #names = inject(NamesApi).latest;

  readonly #translated = computed(() => {
    const names = this.#names();
    return this.#i18n.lang() === 'uk' && names !== undefined
      ? { categories: ukrainianNames(names.categories), labels: ukrainianNames(names.labels) }
      : NO_TRANSLATED_NAMES;
  });

  readonly texts = computed<NameTexts>(() => ({
    ...this.#core(),
    translated: this.#translated(),
  }));
}

function ukrainianNames(
  items: readonly { readonly name: string; readonly nameUk: string | null }[],
): ReadonlyMap<string, string> {
  return new Map(
    items.flatMap(({ name, nameUk }) => (nameUk === null ? [] : [[name, nameUk] as const])),
  );
}
