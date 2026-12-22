import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { FormField, form, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import type { IconDefinition } from '@fortawesome/free-solid-svg-icons';
import { asApiProblem, problemMessage, type ApiProblem } from '../../core/api/api-error';
import { BudgetApi, type BudgetLine } from '../../core/api/budget-api';
import { ProgressRow } from '../../core/progress/progress-row';
import { spentPercent } from '../../core/budget';
import { CORE_MESSAGES } from '../../core/core.messages';
import { type AlertSource, alertAfterChange } from '../../core/form-alert';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { overBudgetIcon } from '../../core/icon/icons';
import { amountErrorText, formatMinor, formatMoney, parseAmount } from '../../core/money';
import { BUDGET_MESSAGES } from './budget.messages';

interface PlanDraft {
  amount: string;
}

/** An empty or zero amount removes the plan. */
function plannedMinorOf(text: string, exponent: number): number | undefined {
  if (text.trim() === '') return 0;
  const parsed = parseAmount(text, exponent);
  if (parsed.ok) return parsed.minor;
  return parsed.reason === 'zero' ? 0 : undefined;
}

/** One category's plan and spending in a currency; the row opens its plan editor when pressed. */
@Component({
  selector: 'app-budget-card',
  imports: [FormField, Icon, MatButtonModule, MatFormFieldModule, MatInputModule, ProgressRow],
  providers: [provideFormFieldDefaults()],
  templateUrl: './budget-card.html',
  styleUrl: './budget-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BudgetCard {
  readonly line = input.required<BudgetLine>();
  readonly title = input.required<string>();
  readonly icon = input.required<IconDefinition>();
  readonly exponent = input.required<number>();
  readonly month = input.required<string>();
  readonly editing = input.required<boolean>();
  /** A save runs on the page, so no row may open or close an editor. */
  readonly locked = input.required<boolean>();
  readonly toggled = output();
  readonly saved = output();
  /** The answer was lost, so the page may be out of date. */
  readonly reloadRequested = output();

  readonly #api = inject(BudgetApi);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);

  protected readonly m = this.#i18n.text(BUDGET_MESSAGES);
  protected readonly overBudgetIcon = overBudgetIcon;
  protected readonly canPlan = computed(() => this.line().category !== null);
  protected readonly percent = computed(() => {
    const { plannedMinor, spentMinor } = this.line();
    return plannedMinor === null ? null : spentPercent(plannedMinor, spentMinor);
  });
  protected readonly over = computed(() => {
    const { plannedMinor, spentMinor } = this.line();
    return plannedMinor !== null && spentMinor > plannedMinor;
  });
  protected readonly progressLabel = computed(() => this.m().progress(this.title()));

  readonly #money = (minor: number): string =>
    formatMoney(minor, this.exponent(), this.line().currency);
  protected readonly amounts = computed(() => {
    const { plannedMinor, spentMinor } = this.line();
    const spent = this.#money(spentMinor);
    return plannedMinor === null ? spent : this.m().spentOf(spent, this.#money(plannedMinor));
  });
  protected readonly rest = computed(() => {
    const { plannedMinor, spentMinor } = this.line();
    if (plannedMinor === null) return '';
    return this.over()
      ? `${this.m().overBy} ${this.#money(spentMinor - plannedMinor)}`
      : `${this.m().left} ${this.#money(plannedMinor - spentMinor)}`;
  });

  readonly #plannedInput = computed(() => {
    const planned = this.line().plannedMinor;
    return planned === null ? '' : formatMinor(planned, this.exponent());
  });
  /** Opening or closing the editor drops the typed text. */
  readonly #model = linkedSignal<readonly [boolean, string], PlanDraft>({
    source: () => [this.editing(), this.#plannedInput()],
    computation: ([, amount]) => ({ amount }),
  });
  protected readonly form = form(this.#model, (path) => {
    validate(path.amount, ({ value }) => {
      if (plannedMinorOf(value(), this.exponent()) !== undefined) return undefined;
      const message = amountErrorText(value(), this.exponent(), this.#core());
      return message === undefined ? undefined : { kind: 'amount', message };
    });
  });
  protected readonly amountError = computed(() => {
    const state = this.form.amount();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });

  readonly #problem = linkedSignal<AlertSource<PlanDraft>, ApiProblem | undefined>({
    source: () => [this.#model(), undefined],
    computation: alertAfterChange,
  });
  protected readonly error = computed(() => {
    const problem = this.#problem();
    return problem === undefined ? '' : problemMessage(problem, this.#core());
  });

  readonly saving = computed(() => this.form().submitting());

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    void submit(this.form, {
      action: async () => {
        const month = this.month();
        const { category, currency } = this.line();
        const amountMinor = plannedMinorOf(this.#model().amount, this.exponent());
        if (category === null || amountMinor === undefined) return undefined;
        this.#problem.set(undefined);
        try {
          await this.#api.setPlan({ month, category, currency, amountMinor });
          // A save that lands after the month changed belongs to a page no longer shown.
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
}
