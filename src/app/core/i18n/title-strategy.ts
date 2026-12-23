import { Injectable, effect, inject, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { type RouterStateSnapshot, TitleStrategy } from '@angular/router';
import { I18n } from './i18n';
import { TITLE_MESSAGES, type TitleKey, isTitleKey } from './titles.messages';

const APP_NAME = 'Money Flow';

/** Titles each page in the chosen language, and again when the language changes. */
@Injectable({ providedIn: 'root' })
export class I18nTitleStrategy extends TitleStrategy {
  readonly #title = inject(Title);
  readonly #messages = inject(I18n).text(TITLE_MESSAGES);
  readonly #key = signal<TitleKey | undefined>(undefined);

  constructor() {
    super();
    effect(() => {
      const key = this.#key();
      this.#title.setTitle(key === undefined ? APP_NAME : `${this.#messages()[key]} - ${APP_NAME}`);
    });
  }

  override updateTitle(snapshot: RouterStateSnapshot): void {
    const key = this.buildTitle(snapshot);
    this.#key.set(isTitleKey(key) ? key : undefined);
  }
}
