import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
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
import { asApiProblem, problemMessage } from '../../core/api/api-error';
import type { Currency } from '../../core/api/api-types';
import { NamesApi } from '../../core/api/names-api';
import { defaultCurrency, exponentOf } from '../../core/api/reference-api';
import { SavingsApi } from '../../core/api/savings-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { focusFirstInvalid } from '../../core/focus';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import {
  MAX_NAME,
  SAVING_TITLE_MAX,
  nameWithUkrainian,
  savingName,
} from '../../core/category-name/category-text';
import { I18n } from '../../core/i18n/i18n';
import { isValidDue, targetError, toGoal } from './goal';
import { SAVINGS_MESSAGES } from './savings.messages';

interface NewSavingModel {
  readonly name: string;
  readonly nameUk: string;
  readonly currency: string;
  readonly target: string;
  readonly dueOn: string;
}

/** Asks a name and, if wanted, a goal; the goal is a second request on the saving just made. */
@Component({
  selector: 'app-new-saving-form',
  imports: [FormField, MatButtonModule, MatFormFieldModule, MatInputModule],
  providers: [provideFormFieldDefaults()],
  templateUrl: './new-saving-form.html',
  styleUrl: './new-saving-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewSavingForm {
  readonly currencies = input.required<readonly Currency[]>();
  /** The category names in the list; undefined while the list is not known. */
  readonly existing = input.required<readonly string[] | undefined>();
  readonly created = output();
  /** The saving exists, or may exist: the list is out of date. */
  readonly reloadRequested = output();

  readonly #api = inject(SavingsApi);
  readonly #names = inject(NamesApi).latest;
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(SAVINGS_MESSAGES);

  readonly #model = linkedSignal<readonly Currency[], NewSavingModel>({
    source: () => this.currencies(),
    computation: (currencies, previous) => {
      const typed = previous?.value ?? {
        name: '',
        nameUk: '',
        currency: '',
        target: '',
        dueOn: '',
      };
      return { ...typed, currency: typed.currency || this.#defaultCurrency(currencies) };
    },
  });
  protected readonly error = signal('');
  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');
  // Lower case. A later Save finds this form's own saving under a taken name.
  #madeCategory: string | undefined;

  protected readonly form = form(this.#model, (path) => {
    validate(path.name, ({ value }) => {
      const name = value().trim();
      if (!name) return { kind: 'name', message: this.m().enterName };
      return name.length > SAVING_TITLE_MAX
        ? { kind: 'name', message: this.m().nameTooLong(SAVING_TITLE_MAX) }
        : undefined;
    });
    validate(path.nameUk, ({ value }) =>
      value().trim().length > MAX_NAME
        ? { kind: 'nameUk', message: this.m().nameTooLong(MAX_NAME) }
        : undefined,
    );
    validate(path.target, ({ value, valueOf }) => {
      const wanted = value().trim() !== '' || valueOf(path.dueOn) !== '';
      if (!wanted) return undefined;
      const message = targetError(value(), this.#exponent(valueOf(path.currency)), this.#core());
      return message === undefined ? undefined : { kind: 'target', message };
    });
    validate(path.dueOn, ({ value }) =>
      isValidDue(value()) ? undefined : { kind: 'dueOn', message: this.m().enterDay },
    );
  });

  protected readonly nameMessage = computed(() => this.#touchedError(this.form.name()));
  protected readonly nameUkMessage = computed(() => this.#touchedError(this.form.nameUk()));
  protected readonly targetMessage = computed(() => this.#touchedError(this.form.target()));
  protected readonly dueMessage = computed(() => this.#touchedError(this.form.dueOn()));

  readonly submitting = computed(() => this.form().submitting());

  constructor() {
    afterNextRender(() => this.nameInput()?.nativeElement.focus(), { injector: this.#injector });
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    void submit(this.form, {
      action: async () => {
        this.error.set('');
        const { name, nameUk, currency, target, dueOn } = this.#model();
        if (this.#namesAnotherSaving(name)) {
          this.error.set(this.m().existsAlready);
          return undefined;
        }
        const wanted = savingName(name.trim()).toLowerCase();
        // Read before the request: after a lost answer the reload lists the saving itself.
        const listed = this.existing()?.some((c) => c.toLowerCase() === wanted) ?? true;
        let made = false;
        try {
          const saving = await this.#api.create(name, nameUk.trim() || undefined);
          const category = saving.category.toLowerCase();
          if (!saving.created && category !== this.#madeCategory) {
            this.error.set(this.m().existsAlready);
            return undefined;
          }
          this.#madeCategory = category;
          made = true;
          if (target.trim() !== '') {
            await this.#api.setGoal(
              saving.category,
              currency,
              toGoal(target, dueOn, this.#exponent(currency)),
            );
          }
          this.created.emit();
        } catch (error) {
          const problem = asApiProblem(error);
          this.error.set(
            problem.code === 'network'
              ? this.m().lostOnSave
              : problemMessage(problem, this.#core()),
          );
          const lost = problem.code === 'network';
          if (lost && !made && !listed) this.#madeCategory = wanted;
          if (made || lost) this.reloadRequested.emit();
        }
        return undefined;
      },
      onInvalid: () => focusFirstInvalid(this.#host.nativeElement, this.#injector),
    });
  }

  #namesAnotherSaving(typed: string): boolean {
    const savings = this.#names()?.categories.filter(({ kind }) => kind === 'savings') ?? [];
    const named = nameWithUkrainian(typed, savings);
    return named !== undefined && named.toLowerCase() !== this.#madeCategory;
  }

  #touchedError(state: { touched(): boolean; errors(): readonly { message?: string }[] }) {
    return state.touched() ? state.errors()[0]?.message : undefined;
  }

  #defaultCurrency(currencies: readonly Currency[]): string {
    return defaultCurrency(currencies.map((c) => c.code));
  }

  #exponent(code: string): number {
    return exponentOf(this.currencies(), code) ?? 0;
  }
}
