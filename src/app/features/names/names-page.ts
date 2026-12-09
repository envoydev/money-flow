import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PeriodsApi } from '../../core/api/periods-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { categoryIcon } from '../../core/icon/icons';
import { blockTitle } from '../../core/period/period';
import { NameForm } from './name-form';
import { NAMES_MESSAGES } from './names.messages';

@Component({
  selector: 'app-names-page',
  imports: [Icon, NameForm, RouterLink],
  templateUrl: './names-page.html',
  styleUrl: './names-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NamesPage {
  readonly #api = inject(PeriodsApi);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #names = resource({ loader: () => this.#api.names() });

  protected readonly m = this.#i18n.text(NAMES_MESSAGES);
  protected readonly loaded = computed(() => this.#names.hasValue());
  protected readonly loadFailed = computed(() => this.#names.error() !== undefined);
  protected readonly categories = computed(() =>
    (this.#names.hasValue() ? this.#names.value().blocks : []).map((name) => ({
      name,
      title: blockTitle(name, this.#core()),
      icon: categoryIcon(name),
    })),
  );
  protected readonly labels = computed(() =>
    this.#names.hasValue() ? this.#names.value().labels : [],
  );

  protected reload(): void {
    this.#names.reload();
  }
}
