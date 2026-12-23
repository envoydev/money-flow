import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  viewChild,
} from '@angular/core';
import { FormField, form, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { asApiProblem, problemMessage, type ApiProblem } from '../../core/api/api-error';
import type { Category } from '../../core/api/api-types';
import { BudgetApi } from '../../core/api/budget-api';
import { NO_BLOCK } from '../../core/api/records-query';
import { defaultCurrency } from '../../core/api/reference-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { type AlertSource, alertAfterChange } from '../../core/form-alert';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { amountErrorText, parseAmount } from '../../core/money';
import {
  MAX_NAME,
  categoryFromText,
  categoryText,
  isSharedTitle,
} from '../../core/category-name/category-text';
import { ShownNames } from '../../core/category-name/shown-names';
import { BUDGET_MESSAGES } from './budget.messages';

interface NewPlan {
  category: string;
  amount: string;
  currency: string;
}

/** Plans a category for the month; a category name not known yet is created by the save. */
@Component({
  selector: 'app-plan-form',
  imports: [FormField, MatButtonModule, MatFormFieldModule, MatInputModule],
  providers: [provideFormFieldDefaults()],
  templateUrl: './plan-form.html',
  styleUrl: './plan-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanForm {
  readonly month = input.required<string>();
  readonly categories = input.required<readonly Category[]>();
  readonly exponents = input.required<ReadonlyMap<string, number>>();
  readonly saved = output();
  /** The answer was lost, so the page may be out of date. */
  readonly reloadRequested = output();
  readonly cancelled = output();

  readonly #api = inject(BudgetApi);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #nameTexts = inject(ShownNames).texts;
  private readonly categoryField = viewChild.required<ElementRef<HTMLInputElement>>('category');

  protected readonly m = this.#i18n.text(BUDGET_MESSAGES);
  protected readonly categoryTexts = computed(() =>
    this.categories().map(({ name }) => categoryText(name, this.categories(), this.#nameTexts())),
  );
  protected readonly currencies = computed(() => [...this.exponents().keys()]);

  readonly #model = linkedSignal<readonly string[], NewPlan>({
    source: this.currencies,
    computation: (codes, previous) => {
      const draft = previous?.value ?? { category: '', amount: '', currency: '' };
      if (codes.includes(draft.currency)) return draft;
      return { ...draft, currency: defaultCurrency(codes) };
    },
  });
  readonly #exponent = computed(() => this.exponents().get(this.#model().currency) ?? 0);

  protected readonly form = form(this.#model, (path) => {
    validate(path.category, ({ value }) => {
      const name = value().trim();
      const m = this.m();
      if (name === '') return { kind: 'blank', message: m.categoryBlank };
      if (isSharedTitle(name, this.categories(), this.#nameTexts())) {
        return { kind: 'shared', message: this.#core().sharedCategory };
      }
      if (this.#storedCategory(name).length > MAX_NAME) {
        return { kind: 'long', message: m.categoryTooLong(MAX_NAME) };
      }
      return name === NO_BLOCK ? { kind: 'reserved', message: m.categoryReserved } : undefined;
    });
    validate(path.amount, ({ value }) => {
      const message = amountErrorText(value(), this.#exponent(), this.#core());
      return message === undefined ? undefined : { kind: 'amount', message };
    });
  });

  readonly #firstError = (
    field: () => { touched(): boolean; errors(): readonly { message?: string }[] },
  ) =>
    computed(() => {
      const state = field();
      return state.touched() ? state.errors()[0]?.message : undefined;
    });
  protected readonly categoryError = this.#firstError(() => this.form.category());
  protected readonly amountError = this.#firstError(() => this.form.amount());

  readonly #problem = linkedSignal<AlertSource<NewPlan>, ApiProblem | undefined>({
    source: () => [this.#model(), undefined],
    computation: alertAfterChange,
  });
  protected readonly error = computed(() => {
    const problem = this.#problem();
    return problem === undefined ? '' : problemMessage(problem, this.#core());
  });

  constructor() {
    afterNextRender(() => this.categoryField().nativeElement.focus());
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    void submit(this.form, {
      action: async () => {
        const month = this.month();
        const { category, amount, currency } = this.#model();
        const parsed = parseAmount(amount, this.#exponent());
        if (!parsed.ok) return undefined;
        this.#problem.set(undefined);
        try {
          await this.#api.setPlan({
            month,
            category: this.#storedCategory(category),
            currency,
            amountMinor: parsed.minor,
          });
          if (this.month() === month) this.saved.emit();
        } catch (error) {
          const problem = asApiProblem(error);
          if (problem.code === 'network') this.reloadRequested.emit();
          if (this.month() === month) this.#problem.set(problem);
        }
        return undefined;
      },
    });
  }

  #storedCategory(text: string): string {
    return categoryFromText(text, this.categories(), this.#nameTexts());
  }
}
