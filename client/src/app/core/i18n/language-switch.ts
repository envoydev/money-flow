import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { I18n, type Lang } from './i18n';

const OTHER: Readonly<Record<Lang, { readonly lang: Lang; readonly label: string }>> = {
  en: { lang: 'uk', label: 'Українська' },
  uk: { lang: 'en', label: 'English' },
};

/** One button that switches to the other language; its label is in that language. */
@Component({
  selector: 'app-language-switch',
  imports: [MatButtonModule],
  templateUrl: './language-switch.html',
  styleUrl: './language-switch.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LanguageSwitch {
  readonly #i18n = inject(I18n);

  protected readonly other = computed(() => OTHER[this.#i18n.lang()]);

  protected switchLanguage(): void {
    this.#i18n.setLang(this.other().lang);
  }
}
