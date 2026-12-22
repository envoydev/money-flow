import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { CORE_MESSAGES } from '../core.messages';
import { I18n } from '../i18n/i18n';
import { blockTitle } from '../period/period';

/** A category's shown name, without its stored `pot:` or `savings:` prefix. */
@Component({
  selector: 'app-category-name',
  templateUrl: './category-name.html',
  styleUrl: './category-name.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CategoryName {
  readonly name = input.required<string | null>();

  readonly #text = inject(I18n).text(CORE_MESSAGES);
  protected readonly title = computed(() => blockTitle(this.name(), this.#text()));
}
