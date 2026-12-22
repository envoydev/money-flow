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
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { CATEGORY_ICONS, categoryIcon, isCategoryIcon } from '../../core/icon/icons';
import { pickedIcons } from '../../core/icon/picked-icons';
import { PageHeader } from '../../core/page-header/page-header';
import { lastValue } from '../../core/last-value';
import { injectQueuedReload, injectReloadOnChange } from '../../core/records-changed';
import { blockTitle, categoryText } from '../../core/category-name/category-text';
import { NameForm } from './name-form';
import { CATEGORIES_MESSAGES } from './settings.messages';

const ICON_KEYS = Object.keys(CATEGORY_ICONS).filter(isCategoryIcon);
const UNPICKED_ICON = categoryIcon('');

@Component({
  selector: 'app-categories-page',
  imports: [CdkListbox, CdkOption, Icon, MatButtonModule, NameForm, PageHeader, RouterLink],
  templateUrl: './categories-page.html',
  styleUrl: './categories-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CategoriesPage {
  readonly #namesApi = inject(NamesApi);
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #list = resource({ loader: () => this.#namesApi.names() });
  protected readonly reload = injectQueuedReload(this.#list);
  private readonly listbox = viewChild<ElementRef<HTMLElement>>('picker');

  protected readonly m = this.#i18n.text(CATEGORIES_MESSAGES);
  readonly #lastList = lastValue(this.#list);
  protected readonly loaded = computed(() => this.#lastList() !== undefined);
  protected readonly loadFailed = computed(() => this.#list.error() !== undefined);
  readonly #pickedIcons = computed(() => pickedIcons(this.#lastList()));
  protected readonly categories = computed(() =>
    (this.#lastList()?.blocks ?? []).map((name, _index, names) => {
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
  protected readonly labels = computed(() => this.#lastList()?.labels ?? []);

  protected readonly picking = signal<string | undefined>(undefined);
  protected readonly pickingTitle = computed(() =>
    blockTitle(this.picking() ?? null, this.#core()),
  );
  protected readonly pickingKey = computed(() => {
    const name = this.picking();
    return name === undefined ? undefined : this.#pickedIcons().get(name);
  });
  protected readonly iconOptions = computed(() => {
    const names = this.m().iconNames;
    return ICON_KEYS.map((key) => ({ key, icon: CATEGORY_ICONS[key], label: names[key] }));
  });
  protected readonly iconSaved = signal('');
  protected readonly iconError = signal('');
  /** A failed save whose picker is no longer open. */
  protected readonly missedError = signal('');
  protected readonly busy = signal(false);

  constructor() {
    injectReloadOnChange(this.#list);
  }

  protected openPicker(name: string): void {
    this.iconSaved.set('');
    this.iconError.set('');
    this.missedError.set('');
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
    if (name === undefined || this.busy()) return;
    this.busy.set(true);
    this.iconError.set('');
    this.missedError.set('');
    try {
      await this.#namesApi.setIcon(name, icon);
      this.reload();
      this.iconSaved.set(this.m().iconSaved(blockTitle(name, this.#core())));
      if (this.picking() !== name) return;
      this.picking.set(undefined);
      afterNextRender(
        () =>
          this.#host.nativeElement
            .querySelector<HTMLElement>(`button.pick[data-name="${CSS.escape(name)}"]`)
            ?.focus(),
        { injector: this.#injector },
      );
    } catch (error) {
      const problem = asApiProblem(error);
      // A lost answer can hide a saved icon.
      if (problem.code === 'network') this.reload();
      const text = problemMessage(problem, this.#core());
      if (this.picking() === name) this.iconError.set(text);
      else this.missedError.set(`${this.m().iconsFor(blockTitle(name, this.#core()))}: ${text}`);
    } finally {
      this.busy.set(false);
    }
  }
}
