import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { categoryTitle } from './category-text';
import { ShownNames } from './shown-names';

/** A category's shown name, without its stored `pot:` or `savings:` prefix. */
@Component({
  selector: 'app-category-name',
  templateUrl: './category-name.html',
  styleUrl: './category-name.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CategoryName {
  readonly name = input.required<string | null>();

  readonly #nameTexts = inject(ShownNames).texts;
  protected readonly title = computed(() => categoryTitle(this.name(), this.#nameTexts()));
}
