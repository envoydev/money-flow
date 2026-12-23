import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormField, form, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { asApiProblem, problemMessage, type ApiProblem } from '../../core/api/api-error';
import type { Category } from '../../core/api/api-types';
import { NamesApi, type CreatedName } from '../../core/api/names-api';
import { NO_NAME } from '../../core/api/records-query';
import { CORE_MESSAGES } from '../../core/core.messages';
import { type AlertSource, alertAfterChange } from '../../core/form-alert';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import {
  MAX_NAME,
  categoryTitle,
  categoryFromText,
  isSharedTitle,
  isTitledPot,
  sameText,
  withoutSavings,
} from '../../core/category-name/category-text';
import { isSharedLabel, labelFromText, labelTitle } from '../../core/category-name/label-text';
import { ShownNames } from '../../core/category-name/shown-names';
import { CATEGORIES_MESSAGES } from './settings.messages';

export type NameKind = 'category' | 'label';

interface NameDraft {
  name: string;
  nameUk: string;
}

/** The fields and the Add button that create a category or a label. */
@Component({
  selector: 'app-name-form',
  imports: [FormField, MatButtonModule, MatFormFieldModule, MatInputModule],
  providers: [provideFormFieldDefaults()],
  templateUrl: './name-form.html',
  styleUrl: './name-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NameForm {
  readonly kind = input.required<NameKind>();
  readonly added = output<CreatedName>();

  readonly #api = inject(NamesApi);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #nameTexts = inject(ShownNames).texts;
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');
  readonly #labels = computed(() => this.#api.latest()?.labels ?? []);
  readonly #model = signal<NameDraft>({ name: '', nameUk: '' });

  protected readonly m = this.#i18n.text(CATEGORIES_MESSAGES);
  protected readonly fieldId = computed(() => `new-${this.kind()}`);
  protected readonly label = computed(() =>
    this.kind() === 'category' ? this.m().newCategory : this.m().newLabel,
  );

  protected readonly form = form(this.#model, (path) => {
    validate(path.name, ({ value }) => {
      const name = value().trim();
      const m = this.m();
      if (name === '') return { kind: 'blank', message: m.nameBlank };
      if (name.length > MAX_NAME) return { kind: 'long', message: m.nameTooLong(MAX_NAME) };
      if (this.#isShared(name)) return { kind: 'shared', message: m.nameShared };
      return this.kind() === 'category' && name === NO_NAME
        ? { kind: 'reserved', message: m.categoryReserved }
        : undefined;
    });
    validate(path.nameUk, ({ value }) =>
      value().trim().length > MAX_NAME
        ? { kind: 'long', message: this.m().nameTooLong(MAX_NAME) }
        : undefined,
    );
  });

  protected readonly fieldError = computed(() => {
    const state = this.form.name();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });
  protected readonly nameUkError = computed(() => {
    const state = this.form.nameUk();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });

  readonly #problem = linkedSignal<AlertSource<NameDraft>, ApiProblem | undefined>({
    source: () => [this.#model(), undefined],
    computation: alertAfterChange,
  });
  protected readonly error = computed(() => {
    const problem = this.#problem();
    return problem === undefined ? '' : problemMessage(problem, this.#core());
  });
  protected readonly status = signal('');

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    void submit(this.form, {
      action: async () => {
        this.#problem.set(undefined);
        this.status.set('');
        try {
          // Only the read names tell a new name from the Ukrainian name of one that exists.
          if (this.#api.latest() === undefined) await this.#api.names();
          if (this.form().invalid()) return undefined;
          const name = this.#nameToSend();
          const nameUk = this.#model().nameUk.trim() || undefined;
          const created = await (this.kind() === 'category'
            ? this.#api.createCategory(name, nameUk)
            : this.#api.createLabel(name, nameUk));
          const shown =
            this.kind() === 'category'
              ? categoryTitle(created.name, this.#nameTexts())
              : labelTitle(created.name, this.#nameTexts());
          const there = this.m().alreadyThere(shown);
          const existing = nameUk === undefined ? there : `${there} ${this.m().nameUkKept}`;
          this.status.set(created.created ? this.m().added : existing);
          this.form().reset({ name: '', nameUk: '' });
          this.field().nativeElement.focus();
          this.added.emit(created);
        } catch (error) {
          this.#problem.set(asApiProblem(error));
        }
        return undefined;
      },
    });
  }

  /** A name typed as the title of one that exists is that one, not a new one. */
  #nameToSend(): string {
    const { name } = this.#model();
    return this.kind() === 'category'
      ? categoryFromText(name, this.#categoriesFor(name), this.#nameTexts())
      : labelFromText(name, this.#labels(), this.#nameTexts());
  }

  /** A new category may have the title of money set aside, but not its Ukrainian name. */
  #categoriesFor(name: string): readonly Category[] {
    return withoutSavings(this.#api.latest()?.categories ?? []).filter(
      (category) =>
        !isTitledPot(category) ||
        sameText(category.name, name.trim()) ||
        sameText(category.nameUk ?? '', name.trim()),
    );
  }

  #isShared(name: string): boolean {
    return this.kind() === 'category'
      ? isSharedTitle(name, this.#categoriesFor(name), this.#nameTexts())
      : isSharedLabel(name, this.#labels(), this.#nameTexts());
  }
}
