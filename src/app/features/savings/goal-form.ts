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
import { SavingsApi, type SavingsGoal } from '../../core/api/savings-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { focusFirstInvalid } from '../../core/focus';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { formatMinor } from '../../core/money';
import { isValidDue, targetError, toGoal } from './goal';
import { SAVINGS_MESSAGES } from './savings.messages';

const DEFAULT_CURRENCY = 'UAH';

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

  readonly #api = inject(SavingsApi);
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(SAVINGS_MESSAGES);

  readonly #model = linkedSignal(() => {
    const initial = this.goal();
    const currency = this.currency() ?? this.#defaultCurrency();
    return {
      currency,
      target: initial ? formatMinor(initial.targetMinor, this.#exponent(currency)) : '',
      dueOn: initial?.dueOn ?? '',
    };
  });
  protected readonly problem = signal('');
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

  protected readonly fixedCurrency = computed(() => this.currency());
  protected readonly targetMessage = computed(() => {
    const state = this.form.target();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });
  protected readonly dueMessage = computed(() => {
    const state = this.form.dueOn();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });

  constructor() {
    afterNextRender(() => this.targetInput()?.nativeElement.focus(), { injector: this.#injector });
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    void submit(this.form, {
      action: async () => {
        this.problem.set('');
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
          this.problem.set(
            problem.code === 'network'
              ? this.m().lostOnSave
              : problemMessage(problem, this.#core()),
          );
        }
        return undefined;
      },
      onInvalid: () => focusFirstInvalid(this.#host.nativeElement, this.#injector),
    });
  }

  #defaultCurrency(): string {
    const codes = this.currencies().map((c) => c.code);
    return codes.includes(DEFAULT_CURRENCY) ? DEFAULT_CURRENCY : (codes[0] ?? '');
  }

  #exponent(code: string = this.#model().currency): number {
    return this.currencies().find((c) => c.code === code)?.exponent ?? 0;
  }
}
