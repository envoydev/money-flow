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
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { ApiProblem, asApiProblem, problemText } from '../../core/api/api-error';
import { Currency, Direction, MoneyRecord, NewRecord, Storage } from '../../core/api/api-types';
import { localToday } from '../../core/dates';
import { DIRECTIONS, DIRECTION_LABELS } from './directions';
import { amountErrorText, parseAmount } from '../../core/money';
import { RecordsApi } from './records-api';

interface RecordFormModel {
  occurredOn: string;
  amount: string;
  refund: boolean;
  currency: string;
  direction: Direction;
  label: string;
  storageId: string;
}

const DEFAULT_CURRENCY = 'UAH';
const DEFAULT_DIRECTION: Direction = 'spend';
const STORAGE_DIRECTIONS: readonly Direction[] = ['income', 'spend'];
const MAX_LABEL_LENGTH = 200;
const CONNECTION_LOST_TEXT = 'Connection lost - check the list before you add it again.';

@Component({
  selector: 'app-record-form',
  imports: [FormField, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatInputModule],
  providers: [provideFormFieldDefaults()],
  templateUrl: './record-form.html',
  styleUrl: './record-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordForm {
  readonly currencies = input.required<readonly Currency[]>();
  readonly storages = input<readonly Storage[]>([]);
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
      storageId: '',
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
      const message = amountErrorText(value(), this.#exponent());
      return message === undefined ? undefined : { kind: 'amount', message };
    });
    validate(path.label, ({ value }) =>
      value().trim().length > MAX_LABEL_LENGTH
        ? { kind: 'label', message: `Keep the label to ${MAX_LABEL_LENGTH} characters.` }
        : undefined,
    );
  });

  readonly #problem = signal<ApiProblem | undefined>(undefined);

  protected readonly showStorage = computed(() =>
    STORAGE_DIRECTIONS.includes(this.#model().direction),
  );
  protected readonly noStorageChosen = computed(() => this.#model().storageId === '');
  protected readonly isTransfer = computed(() => this.#model().direction === 'transfer');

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
    const { occurredOn, amount, refund, currency, direction, label, storageId } = this.#model();
    const parsed = parseAmount(amount, this.#exponent());
    if (!parsed.ok) throw new Error('amount validated before submit');
    const record: NewRecord = {
      occurredOn,
      amountMinor: refund ? -parsed.minor : parsed.minor,
      currency,
      direction,
      ...(this.showStorage() && storageId !== '' ? { storageId: Number(storageId) } : {}),
    };
    const trimmed = label.trim();
    return trimmed ? { ...record, label: trimmed } : record;
  }
}
