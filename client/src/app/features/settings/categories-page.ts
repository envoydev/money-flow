import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { CdkListbox, CdkOption } from '@angular/cdk/listbox';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { asApiProblem, problemMessage } from '../../core/api/api-error';
import type { Names } from '../../core/api/api-types';
import { NamesApi } from '../../core/api/names-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { CATEGORY_ICONS, categoryIcon, editIcon, isCategoryIcon } from '../../core/icon/icons';
import { PageHeader } from '../../core/page-header/page-header';
import { focusAfterRender, focusAfterRenderIfLost } from '../../core/focus';
import { lastValue } from '../../core/last-value';
import { injectQueuedReload, injectReloadOnChange } from '../../core/records-changed';
import { categoryTitle, categoryText } from '../../core/category-name/category-text';
import { labelOptions } from '../../core/category-name/label-text';
import { ShownNames } from '../../core/category-name/shown-names';
import { NameForm, type NameKind } from './name-form';
import { NameUkForm } from './name-uk-form';
import { CATEGORIES_MESSAGES } from './settings.messages';

interface NameRef {
  readonly kind: NameKind;
  readonly name: string;
}

interface NameNote {
  readonly kind: NameKind;
  readonly text: string;
}

const ICON_KEYS = Object.keys(CATEGORY_ICONS).filter(isCategoryIcon);

@Component({
  selector: 'app-categories-page',
  imports: [
    CdkListbox,
    CdkOption,
    Icon,
    MatButtonModule,
    NameForm,
    NameUkForm,
    NgTemplateOutlet,
    PageHeader,
    RouterLink,
  ],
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
  readonly #nameTexts = inject(ShownNames).texts;
  readonly #list = resource({ loader: () => this.#namesApi.names() });
  protected readonly reload = injectQueuedReload(this.#list);
  private readonly listbox = viewChild<ElementRef<HTMLElement>>('picker');

  protected readonly m = this.#i18n.text(CATEGORIES_MESSAGES);
  readonly #lastList = lastValue(this.#list);
  protected readonly loaded = computed(() => this.#lastList() !== undefined);
  protected readonly loadFailed = computed(() => this.#list.error() !== undefined);
  protected readonly categories = computed(() =>
    (this.#lastList()?.categories ?? []).map(({ name, kind, icon }, _index, all) => ({
      name,
      title: categoryText(name, all, this.#nameTexts()),
      icon: categoryIcon(name, kind, icon),
      // A sheet category, a saving and money set aside keep their fixed icon.
      pickable: kind === 'custom',
    })),
  );
  protected readonly labels = computed(() =>
    labelOptions(this.#lastList()?.labels ?? [], this.#nameTexts()),
  );

  protected readonly picking = signal<string | undefined>(undefined);
  protected readonly pickingTitle = computed(() =>
    categoryTitle(this.picking() ?? null, this.#nameTexts()),
  );
  protected readonly pickingKey = computed(() => {
    const name = this.picking();
    return this.#lastList()?.categories.find((category) => category.name === name)?.icon;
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

  protected readonly editIcon = editIcon;
  /** The name whose Ukrainian name is being changed; never set while an icon is picked. */
  protected readonly editing = signal<NameRef | undefined>(undefined);
  protected readonly editingNameUk = computed(() => {
    const ref = this.editing();
    return ref === undefined ? null : nameUkOf(ref, this.#lastList());
  });
  protected readonly nameUkSaved = signal<NameNote | undefined>(undefined);
  protected readonly nameUkError = signal('');
  /** A failed save whose form is no longer open. */
  protected readonly nameUkMissed = signal<NameNote | undefined>(undefined);
  protected readonly nameUkBusy = signal(false);

  /** The last saved name, until the list shows it: its new place in the list drops the focus. */
  #moving: (NameRef & { readonly nameUk: string | null }) | undefined;

  constructor() {
    injectReloadOnChange(this.#list);
    effect(() => {
      const list = this.#lastList();
      if (this.loadFailed()) this.#moving = undefined;
      const saved = this.#moving;
      if (saved === undefined || nameUkOf(saved, list) !== saved.nameUk) return;
      focusAfterRenderIfLost(this.#host.nativeElement, this.#injector, editButtonSelector(saved));
      this.#moving = undefined;
    });
  }

  protected openPicker(name: string): void {
    this.editing.set(undefined);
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
      this.iconSaved.set(this.m().iconSaved(categoryTitle(name, this.#nameTexts())));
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
      else
        this.missedError.set(
          `${this.m().iconsFor(categoryTitle(name, this.#nameTexts()))}: ${text}`,
        );
    } finally {
      this.busy.set(false);
    }
  }

  protected titleOf({ kind, name }: NameRef): string {
    return kind === 'category'
      ? (this.categories().find((category) => category.name === name)?.title ?? name)
      : (this.labels().find((label) => label.value === name)?.title ?? name);
  }

  protected openEditor(kind: NameKind, name: string): void {
    this.picking.set(undefined);
    this.#moving = undefined;
    this.nameUkSaved.set(undefined);
    this.nameUkError.set('');
    this.nameUkMissed.set(undefined);
    if (this.isEditing(kind, name)) {
      this.editing.set(undefined);
      return;
    }
    this.editing.set({ kind, name });
    focusAfterRender(this.#host.nativeElement, this.#injector, 'app-name-uk-form input');
  }

  protected isEditing(kind: NameKind, name: string): boolean {
    const ref = this.editing();
    return ref?.kind === kind && ref.name === name;
  }

  protected closeEditor(): void {
    const ref = this.editing();
    if (ref === undefined) return;
    this.editing.set(undefined);
    focusAfterRender(this.#host.nativeElement, this.#injector, editButtonSelector(ref));
  }

  protected async saveNameUk(nameUk: string | null): Promise<void> {
    const ref = this.editing();
    if (ref === undefined || this.nameUkBusy()) return;
    this.nameUkBusy.set(true);
    this.nameUkError.set('');
    this.nameUkMissed.set(undefined);
    try {
      await (ref.kind === 'category'
        ? this.#namesApi.setCategoryNameUk(ref.name, nameUk)
        : this.#namesApi.setLabelNameUk(ref.name, nameUk));
      this.reload();
      this.nameUkSaved.set({
        kind: ref.kind,
        text: nameUk === null ? this.m().nameUkRemoved : this.m().nameUkSaved,
      });
      if (this.editing() !== ref) return;
      this.#moving = { ...ref, nameUk };
      this.closeEditor();
    } catch (error) {
      const problem = asApiProblem(error);
      // A lost answer can hide a saved name.
      if (problem.code === 'network') this.reload();
      const text = problemMessage(problem, this.#core());
      if (this.editing() === ref) this.nameUkError.set(text);
      else {
        this.nameUkMissed.set({
          kind: ref.kind,
          text: `${this.m().nameUkOf(this.titleOf(ref))}: ${text}`,
        });
      }
    } finally {
      this.nameUkBusy.set(false);
    }
  }
}

function nameUkOf({ kind, name }: NameRef, list: Names | undefined): string | null {
  const items = kind === 'category' ? list?.categories : list?.labels;
  return items?.find((item) => item.name === name)?.nameUk ?? null;
}

function editButtonSelector({ kind, name }: NameRef): string {
  return `button.edit-uk[data-kind="${kind}"][data-name="${CSS.escape(name)}"]`;
}
