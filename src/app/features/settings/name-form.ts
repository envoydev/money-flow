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
import { NamesApi, type CreatedName } from '../../core/api/names-api';
import { NO_BLOCK } from '../../core/api/records-query';
import { CORE_MESSAGES } from '../../core/core.messages';
import { type AlertSource, alertAfterChange } from '../../core/form-alert';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { blockTitle } from '../../core/category-name/category-text';
import { CATEGORIES_MESSAGES } from './settings.messages';

export type NameKind = 'category' | 'label';

interface NameDraft {
  name: string;
}

const MAX_NAME = 60;

/** One field and an Add button that create a category or a label. */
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
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');
  readonly #model = signal<NameDraft>({ name: '' });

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
      return this.kind() === 'category' && name === NO_BLOCK
        ? { kind: 'reserved', message: m.categoryReserved }
        : undefined;
    });
  });

  protected readonly fieldError = computed(() => {
    const state = this.form.name();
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
        const name = this.#model().name.trim();
        try {
          const created = await (this.kind() === 'category'
            ? this.#api.createCategory(name)
            : this.#api.createLabel(name));
          const shown =
            this.kind() === 'category' ? blockTitle(created.name, this.#core()) : created.name;
          this.status.set(created.created ? this.m().added : this.m().alreadyThere(shown));
          this.form().reset({ name: '' });
          this.field().nativeElement.focus();
          this.added.emit(created);
        } catch (error) {
          this.#problem.set(asApiProblem(error));
        }
        return undefined;
      },
    });
  }
}
