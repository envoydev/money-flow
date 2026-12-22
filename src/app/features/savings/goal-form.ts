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
  untracked,
  viewChild,
} from '@angular/core';
import { FormField, form, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { asApiProblem, problemMessage } from '../../core/api/api-error';
import type { Currency } from '../../core/api/api-types';
import { SavingsApi, type SavingsGoal } from '../../core/api/savings-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { focusFirstInvalid } from '../../core/focus';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { formatMinor } from '../../core/money';
import { isValidDue, targetError, toGoal } from './goal';
import { SAVINGS_MESSAGES } from './savings.messages';

const DEFAULT_CURRENCY = 'UAH';

interface GoalModel {
  readonly currency: string;
  readonly target: string;
  readonly dueOn: string;
}

/** Sets or changes the goal of one saving; a saving with no money yet also picks its currency. */
@Component({
  selector: 'app-goal-form',
  imports: [FormField, MatButtonModule, MatFormFieldModule, MatInputModule],
  providers: [provideFormFieldDefaults()],
  templateUrl: './goal-form.html',
  styleUrl: './goal-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GoalForm {
  readonly category = input.required<string>();
  /** Null for a saving that holds no money yet. */
  readonly currency = input.required<string | null>();
  readonly currencies = input.required<readonly Currency[]>();
  readonly goal = input<SavingsGoal | null>(null);
  readonly saved = output();
  readonly cancelled = output();
  /** The answer was lost, so the list may be out of date. */
  readonly reloadRequested = output();

  readonly #api = inject(SavingsApi);
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(SAVINGS_MESSAGES);

  // A reload of the list gives a new goal object, which must not wipe what is typed.
  readonly #model = linkedSignal<{ category: string; currency: string | null }, GoalModel>({
    source: () => ({ category: this.category(), currency: this.currency() }),
    computation: ({ category, currency }, previous) =>
      untracked(() => {
        const first = previous?.source.category === category && previous.source.currency === null;
        if (!first || currency === null) return this.#startFrom(currency);
        // The saving got its first currency under an open form: a picked one stays picked.
        return { ...previous.value, currency: this.#picked ? previous.value.currency : currency };
      }),
  });
  /** The user chose a currency in the list. */
  #picked = false;
  protected readonly error = signal('');
  private readonly targetInput = viewChild<ElementRef<HTMLInputElement>>('targetInput');

  protected readonly form = form(this.#model, (path) => {
    validate(path.target, ({ value }) => {
      const message = targetError(value(), this.#exponent(), this.#core());
      return message === undefined ? undefined : { kind: 'target', message };
    });
    validate(path.dueOn, ({ value }) =>
      isValidDue(value()) ? undefined : { kind: 'dueOn', message: this.m().enterDay },
    );
  });

  /** Null while the form shows its currency list. */
  protected readonly fixedCurrency = computed(() =>
    this.currency() === this.#model().currency ? this.currency() : null,
  );
  protected readonly targetMessage = computed(() => {
    const state = this.form.target();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });
  protected readonly dueMessage = computed(() => {
    const state = this.form.dueOn();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });

  readonly submitting = computed(() => this.form().submitting());

  constructor() {
    afterNextRender(() => this.targetInput()?.nativeElement.focus(), { injector: this.#injector });
  }

  protected pickCurrency(): void {
    this.#picked = true;
  }

  protected cancel(): void {
    if (!this.submitting()) this.cancelled.emit();
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    void submit(this.form, {
      action: async () => {
        this.error.set('');
        const { currency, target, dueOn } = this.#model();
        try {
          await this.#api.setGoal(
            this.category(),
            currency,
            toGoal(target, dueOn, this.#exponent()),
          );
          this.saved.emit();
        } catch (error) {
          const problem = asApiProblem(error);
          this.error.set(
            problem.code === 'network'
              ? this.m().lostOnSave
              : problemMessage(problem, this.#core()),
          );
          if (problem.code === 'network') this.reloadRequested.emit();
        }
        return undefined;
      },
      onInvalid: () => focusFirstInvalid(this.#host.nativeElement, this.#injector),
    });
  }

  #startFrom(savingCurrency: string | null): GoalModel {
    const initial = this.goal();
    const currency = savingCurrency ?? this.#defaultCurrency();
    return {
      currency,
      target: initial ? formatMinor(initial.targetMinor, this.#exponent(currency)) : '',
      dueOn: initial?.dueOn ?? '',
    };
  }

  #defaultCurrency(): string {
    const codes = this.currencies().map((c) => c.code);
    return codes.includes(DEFAULT_CURRENCY) ? DEFAULT_CURRENCY : (codes[0] ?? '');
  }

  #exponent(code: string = this.#model().currency): number {
    return this.currencies().find((c) => c.code === code)?.exponent ?? 0;
  }
}
