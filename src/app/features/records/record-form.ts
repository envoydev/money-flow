import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  computed,
  inject,
  input,
  linkedSignal,
  output,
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
import { focusFirstInvalid } from '../../core/focus';
import { AlertSource, alertAfterChange } from '../../core/form-alert';
import { Session } from '../../core/auth/session';
import { DIRECTIONS, DIRECTION_LABELS } from './directions';
import { amountErrorText, parseAmount } from '../../core/money';
import { RecordDraft, RecordDraftStore } from './record-draft';
import { RecordsApi } from './records-api';

type RecordFormModel = RecordDraft;

const DEFAULT_CURRENCY = 'UAH';
const DEFAULT_DIRECTION: Direction = 'spend';
const STORAGE_DIRECTIONS: readonly Direction[] = ['income', 'spend'];
const MAX_LABEL_LENGTH = 200;
const CONNECTION_LOST_TEXT = 'Connection lost - check the list before you add it again.';
const STORAGE_NAME_HINT_LENGTH = 24;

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
  readonly listVersion = input<unknown>(undefined);
  readonly created = output<MoneyRecord>();
  readonly reloadRequested = output<void>();

  readonly #api = inject(RecordsApi);
  readonly #drafts = inject(RecordDraftStore);
  readonly #userId = inject(Session).user()?.id;
  readonly #restored = this.#userId === undefined ? undefined : this.#drafts.take(this.#userId);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);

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
      ...this.#restored,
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

  readonly #problem = linkedSignal<AlertSource<RecordFormModel>, ApiProblem | undefined>({
    source: () => [this.#model(), this.listVersion()],
    computation: alertAfterChange,
  });

  protected readonly showStorage = computed(() =>
    STORAGE_DIRECTIONS.includes(this.#model().direction),
  );
  protected readonly noStorageChosen = computed(() => this.#model().storageId === '');
  protected readonly isTransfer = computed(() => this.#model().direction === 'transfer');
  protected readonly longStorageName = computed(() => {
    const id = this.#model().storageId;
    const name = this.storages().find((storage) => String(storage.id) === id)?.name;
    return name !== undefined && name.length > STORAGE_NAME_HINT_LENGTH ? name : undefined;
  });
  protected readonly storageDescribedBy = computed(() => {
    if (this.noStorageChosen()) return 'record-storage-hint';
    return this.longStorageName() === undefined ? null : 'record-storage-name';
  });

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
    void submit(this.form, {
      action: async () => {
        this.#problem.set(undefined);
        this.#saveDraft();
        try {
          this.created.emit(await this.#api.create(this.#newRecord()));
          this.#drafts.clear();
          this.#model.update((m) => ({
            ...m,
            amount: '',
            label: '',
            refund: false,
            direction: DEFAULT_DIRECTION,
          }));
          this.form().reset();
        } catch (error) {
          const problem = asApiProblem(error);
          // A 401 sends the user to log in; the draft brings the record back after.
          if (problem.code !== 'unauthenticated') this.#drafts.clear();
          this.#problem.set(problem);
          if (problem.code === 'network') this.reloadRequested.emit();
        }
        return undefined;
      },
      onInvalid: () => focusFirstInvalid(this.#host.nativeElement, this.#injector),
    });
  }

  #saveDraft(): void {
    if (this.#userId !== undefined) this.#drafts.save(this.#userId, this.#model());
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
