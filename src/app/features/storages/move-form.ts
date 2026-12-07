import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { FormField, form, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { ApiProblem, asApiProblem, problemText } from '../../core/api/api-error';
import { Currency, Move, NewMove, Storage } from '../../core/api/api-types';
import { localToday } from '../../core/dates';
import { amountErrorText, parseAmount } from '../../core/money';
import { StoragesApi } from './storages-api';

interface MoveFormModel {
  occurredOn: string;
  fromStorage: string;
  fromCurrency: string;
  fromAmount: string;
  toStorage: string;
  toCurrency: string;
  toAmount: string;
}

interface Sources {
  storages: readonly Storage[];
  currencies: readonly Currency[];
}

const DEFAULT_CURRENCY = 'UAH';
const CONNECTION_LOST_TEXT = 'Connection lost - check the balances before you move it again.';

function freshModel({ storages, currencies }: Sources): MoveFormModel {
  const currency =
    (currencies.find((c) => c.code === DEFAULT_CURRENCY) ?? currencies[0])?.code ?? '';
  const from = storages[0]?.id;
  const to = storages[1]?.id ?? from;
  return {
    occurredOn: localToday(),
    fromStorage: from === undefined ? '' : String(from),
    fromCurrency: currency,
    fromAmount: '',
    toStorage: to === undefined ? '' : String(to),
    toCurrency: currency,
    toAmount: '',
  };
}

function stillValid(model: MoveFormModel, { storages }: Sources): boolean {
  const ids = new Set(storages.map((s) => String(s.id)));
  return ids.has(model.fromStorage) && ids.has(model.toStorage);
}

@Component({
  selector: 'app-move-form',
  imports: [FormField, MatButtonModule, MatFormFieldModule, MatInputModule],
  providers: [provideFormFieldDefaults()],
  templateUrl: './move-form.html',
  styleUrl: './move-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MoveForm {
  readonly storages = input.required<readonly Storage[]>();
  readonly currencies = input.required<readonly Currency[]>();
  readonly moved = output<Move>();
  readonly reloadRequested = output<void>();

  readonly #api = inject(StoragesApi);

  readonly #sources = computed<Sources>(() => ({
    storages: this.storages(),
    currencies: this.currencies(),
  }));

  readonly #model = linkedSignal<Sources, MoveFormModel>({
    source: this.#sources,
    computation: (sources, previous) =>
      previous && stillValid(previous.value, sources) ? previous.value : freshModel(sources),
  });

  protected readonly form = form(this.#model, (path) => {
    validate(path.occurredOn, ({ value }) =>
      value() ? undefined : { kind: 'date', message: 'Choose a date.' },
    );
    validate(path.fromAmount, ({ value, valueOf }) => {
      const message = amountErrorText(value(), this.#exponentOf(valueOf(path.fromCurrency)));
      return message === undefined ? undefined : { kind: 'amount', message };
    });
    validate(path.toAmount, ({ value, valueOf }) => {
      const currency = valueOf(path.toCurrency);
      if (!value().trim()) {
        return currency === valueOf(path.fromCurrency)
          ? undefined
          : { kind: 'amount', message: 'Enter the amount that arrives.' };
      }
      const message = amountErrorText(value(), this.#exponentOf(currency));
      return message === undefined ? undefined : { kind: 'amount', message };
    });
    validate(path.toStorage, ({ value, valueOf }) =>
      value() === valueOf(path.fromStorage) &&
      valueOf(path.toCurrency) === valueOf(path.fromCurrency)
        ? { kind: 'same', message: 'Pick another storage or another currency.' }
        : undefined,
    );
  });

  readonly #problem = signal<ApiProblem | undefined>(undefined);

  protected readonly sameCurrency = computed(
    () => this.#model().fromCurrency === this.#model().toCurrency,
  );

  protected readonly dateError = this.#firstError(() => this.form.occurredOn());
  protected readonly fromAmountError = this.#firstError(() => this.form.fromAmount());
  protected readonly toAmountError = this.#firstError(() => this.form.toAmount());
  protected readonly toStorageError = this.#firstError(() => this.form.toStorage());

  protected readonly formError = computed(() => {
    const problem = this.#problem();
    if (!problem) return undefined;
    return problem.code === 'network' ? CONNECTION_LOST_TEXT : problemText(problem.code);
  });

  #firstError(field: () => { touched(): boolean; errors(): readonly { message?: string }[] }) {
    return computed(() => {
      const state = field();
      return state.touched() ? state.errors()[0]?.message : undefined;
    });
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    void submit(this.form, async () => {
      this.#problem.set(undefined);
      try {
        this.moved.emit(await this.#api.move(this.#newMove()));
        this.#model.update((m) => ({ ...m, fromAmount: '', toAmount: '' }));
        this.form().reset();
      } catch (error) {
        const problem = asApiProblem(error);
        this.#problem.set(problem);
        if (problem.code === 'network') this.reloadRequested.emit();
      }
      return undefined;
    });
  }

  #exponentOf(code: string): number {
    return this.currencies().find((c) => c.code === code)?.exponent ?? 0;
  }

  #minor(text: string, currency: string): number {
    const parsed = parseAmount(text, this.#exponentOf(currency));
    if (!parsed.ok) throw new Error('amount validated before submit');
    return parsed.minor;
  }

  #newMove(): NewMove {
    const m = this.#model();
    const fromMinor = this.#minor(m.fromAmount, m.fromCurrency);
    const toMinor = m.toAmount.trim() ? this.#minor(m.toAmount, m.toCurrency) : fromMinor;
    return {
      occurredOn: m.occurredOn,
      from: { storageId: Number(m.fromStorage), amountMinor: fromMinor, currency: m.fromCurrency },
      to: { storageId: Number(m.toStorage), amountMinor: toMinor, currency: m.toCurrency },
    };
  }
}
