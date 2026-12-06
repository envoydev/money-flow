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
import { ApiProblem, asApiProblem, problemText } from '../../core/api/api-error';
import { Currency, Direction, MoneyRecord, NewRecord } from '../../core/api/api-types';
import { DIRECTIONS, DIRECTION_LABELS } from './directions';
import { ParseAmountResult, parseAmount } from './money';
import { RecordsApi } from './records-api';

interface RecordFormModel {
  occurredOn: string;
  amount: string;
  refund: boolean;
  currency: string;
  direction: Direction;
  label: string;
}

const DEFAULT_CURRENCY = 'UAH';
const DEFAULT_DIRECTION: Direction = 'spend';
const MAX_LABEL_LENGTH = 200;
const CONNECTION_LOST_TEXT = 'Connection lost - check the list before you add it again.';

const AMOUNT_FAILURE_TEXT = {
  format: 'Enter an amount like 12.30.',
  zero: 'The amount must not be zero.',
  range: 'The amount is too large.',
} as const;

function localToday(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function amountFailureText(
  failure: Extract<ParseAmountResult, { ok: false }>,
  exponent: number,
): string {
  if (failure.reason !== 'precision') return AMOUNT_FAILURE_TEXT[failure.reason];
  return exponent === 0
    ? 'This currency has no decimals - enter a whole number.'
    : `Use at most ${exponent} decimal place${exponent === 1 ? '' : 's'}.`;
}

@Component({
  selector: 'app-record-form',
  imports: [FormField],
  templateUrl: './record-form.html',
  styleUrl: './record-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordForm {
  readonly currencies = input.required<readonly Currency[]>();
  readonly created = output<MoneyRecord>();
  readonly reloadRequested = output<void>();

  readonly #api = inject(RecordsApi);

  protected readonly directions = DIRECTIONS.map((value) => ({
    value,
    label: DIRECTION_LABELS[value],
  }));

  readonly #model = linkedSignal<readonly Currency[], RecordFormModel>({
    source: this.currencies,
    computation: (currencies) => ({
      occurredOn: localToday(),
      amount: '',
      refund: false,
      currency: (currencies.find((c) => c.code === DEFAULT_CURRENCY) ?? currencies[0])?.code ?? '',
      direction: DEFAULT_DIRECTION,
      label: '',
    }),
  });

  readonly #exponent = computed(
    () => this.currencies().find((c) => c.code === this.#model().currency)?.exponent ?? 0,
  );

  protected readonly form = form(this.#model, (path) => {
    validate(path.occurredOn, ({ value }) =>
      value() ? undefined : { kind: 'date', message: 'Choose a date.' },
    );
    validate(path.amount, ({ value }) => {
      if (!value().trim()) return { kind: 'amount', message: 'Enter an amount.' };
      const parsed = parseAmount(value(), this.#exponent());
      return parsed.ok
        ? undefined
        : { kind: 'amount', message: amountFailureText(parsed, this.#exponent()) };
    });
    validate(path.label, ({ value }) =>
      value().trim().length > MAX_LABEL_LENGTH
        ? { kind: 'label', message: `Keep the label to ${MAX_LABEL_LENGTH} characters.` }
        : undefined,
    );
  });

  readonly #problem = signal<ApiProblem | undefined>(undefined);

  protected readonly dateError = this.#firstError(() => this.form.occurredOn());
  protected readonly amountError = this.#firstError(() => this.form.amount());
  protected readonly labelError = this.#firstError(() => this.form.label());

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
        this.created.emit(await this.#api.create(this.#newRecord()));
        this.#model.update((m) => ({ ...m, amount: '', label: '', refund: false }));
        this.form().reset();
      } catch (error) {
        const problem = asApiProblem(error);
        this.#problem.set(problem);
        if (problem.code === 'network') this.reloadRequested.emit();
      }
      return undefined;
    });
  }

  #newRecord(): NewRecord {
    const { occurredOn, amount, refund, currency, direction, label } = this.#model();
    const parsed = parseAmount(amount, this.#exponent());
    if (!parsed.ok) throw new Error('amount validated before submit');
    const record: NewRecord = {
      occurredOn,
      amountMinor: refund ? -parsed.minor : parsed.minor,
      currency,
      direction,
    };
    const trimmed = label.trim();
    return trimmed ? { ...record, label: trimmed } : record;
  }
}
