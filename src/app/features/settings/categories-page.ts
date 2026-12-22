import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { CdkListbox, CdkOption } from '@angular/cdk/listbox';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { asApiProblem, problemMessage } from '../../core/api/api-error';
import { NamesApi } from '../../core/api/names-api';
import { PeriodsApi } from '../../core/api/periods-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { CATEGORY_ICONS, categoryIcon } from '../../core/icon/icons';
import { pickedIcons } from '../../core/icon/picked-icons';
import { PageHeader } from '../../core/page-header/page-header';
import { blockTitle, categoryText } from '../../core/period/period';
import { NameForm } from './name-form';
import { CATEGORIES_MESSAGES } from './settings.messages';

const ICON_KEYS = Object.keys(CATEGORY_ICONS);
const UNPICKED_ICON = categoryIcon('');

@Component({
  selector: 'app-categories-page',
  imports: [CdkListbox, CdkOption, Icon, MatButtonModule, NameForm, PageHeader, RouterLink],
  templateUrl: './categories-page.html',
  styleUrl: './categories-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CategoriesPage {
  readonly #periods = inject(PeriodsApi);
  readonly #names = inject(NamesApi);
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #list = resource({ loader: () => this.#periods.names() });
  private readonly listbox = viewChild<ElementRef<HTMLElement>>('picker');

  protected readonly m = this.#i18n.text(CATEGORIES_MESSAGES);
  protected readonly loaded = computed(() => this.#list.hasValue());
  protected readonly loadFailed = computed(() => this.#list.error() !== undefined);
  readonly #pickedIcons = computed(() =>
    pickedIcons(this.#list.hasValue() ? this.#list.value() : undefined),
  );
  protected readonly categories = computed(() =>
    (this.#list.hasValue() ? this.#list.value().blocks : []).map((name, _index, names) => {
      const picked = this.#pickedIcons().get(name);
      return {
        name,
        title: categoryText(name, names, this.#core()),
        icon: categoryIcon(name, picked),
        // A category the sheets name keeps its fixed icon, so only the rest can be changed.
        pickable: categoryIcon(name) === UNPICKED_ICON,
      };
    }),
  );
  protected readonly labels = computed(() =>
    this.#list.hasValue() ? this.#list.value().labels : [],
  );

  protected readonly picking = signal<string | undefined>(undefined);
  protected readonly pickingTitle = computed(() =>
    blockTitle(this.picking() ?? null, this.#core()),
  );
  protected readonly pickingKey = computed(() => {
    const name = this.picking();
    return name === undefined ? undefined : this.#pickedIcons().get(name);
  });
  protected readonly iconOptions = computed(() =>
    ICON_KEYS.map((key) => ({
      key,
      icon: CATEGORY_ICONS[key]!,
      label: this.m().iconNames[key] ?? key,
    })),
  );
  protected readonly iconSaved = signal('');
  protected readonly iconError = signal('');
  readonly #busy = signal(false);

  protected reload(): void {
    this.#list.reload();
  }

  protected openPicker(name: string): void {
    this.iconSaved.set('');
    this.iconError.set('');
    this.picking.set(this.picking() === name ? undefined : name);
    afterNextRender(() => this.listbox()?.nativeElement.focus(), { injector: this.#injector });
  }

  protected onPick(value: readonly unknown[]): void {
    const key = value[0];
    if (typeof key === 'string') void this.setIcon(key);
    else this.picking.set(undefined);
  }

  protected async setIcon(icon: string | null): Promise<void> {
    const name = this.picking();
    if (name === undefined || this.#busy()) return;
    this.#busy.set(true);
    this.iconError.set('');
    try {
      await this.#names.setIcon(name, icon);
      this.picking.set(undefined);
      this.#list.reload();
      this.iconSaved.set(this.m().iconSaved(blockTitle(name, this.#core())));
      afterNextRender(
        () =>
          this.#host.nativeElement
            .querySelector<HTMLElement>(`button.pick[data-name="${CSS.escape(name)}"]`)
            ?.focus(),
        { injector: this.#injector },
      );
    } catch (error) {
      this.iconError.set(problemMessage(asApiProblem(error), this.#core()));
    } finally {
      this.#busy.set(false);
    }
  }
}
