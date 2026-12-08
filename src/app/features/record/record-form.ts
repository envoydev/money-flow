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
import { ApiProblem, asApiProblem, problemMessage } from '../../core/api/api-error';
import { Currency, Direction, MoneyRecord, NewRecord, Storage } from '../../core/api/api-types';
import { NO_BLOCK } from '../../core/api/records-query';
import { Session } from '../../core/auth/session';
import { DIRECTIONS, DIRECTION_LABELS } from '../../core/directions';
import { focusFirstInvalid } from '../../core/focus';
import { AlertSource, alertAfterChange } from '../../core/form-alert';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { amountErrorText, parseAmount } from '../../core/money';
import { LabelsField } from './labels-field';
import { RecordDraft, RecordDraftStore } from './record-draft';
import { RecordsApi } from './records-api';

/** Where a new record starts: its day, its block, and an amount read from a sheet cell. */
export interface RecordStart {
  readonly occurredOn: string;
  readonly block: string;
  readonly amount: string;
}

const DEFAULT_CURRENCY = 'UAH';
const DEFAULT_DIRECTION: Direction = 'spend';
const STORAGE_DIRECTIONS: readonly Direction[] = ['income', 'spend'];
const MAX_LABEL_LENGTH = 200;
const MAX_BLOCK_LENGTH = 60;
const CONNECTION_LOST_TEXT = 'Connection lost - check the block before you add it again.';

@Component({
  selector: 'app-record-form',
  imports: [
    FormField,
    LabelsField,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
  ],
  providers: [provideFormFieldDefaults()],
  templateUrl: './record-form.html',
  styleUrl: './record-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordForm {
  readonly currencies = input.required<readonly Currency[]>();
  readonly storages = input<readonly Storage[]>([]);
  readonly blockNames = input<readonly string[]>([]);
  readonly labelNames = input<readonly string[]>([]);
  readonly start = input.required<RecordStart>();
  /** The sheet cell this record settles, if any; a cell form keeps no draft. */
  readonly unsettledCellId = input<number | null>(null);
  readonly created = output<MoneyRecord>();

  readonly #api = inject(RecordsApi);
  readonly #drafts = inject(RecordDraftStore);
  readonly #userId = inject(Session).user()?.id;
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  #restored: { draft: RecordDraft | undefined } | undefined;

  protected readonly directions = DIRECTIONS.map((value) => ({
    value,
    label: DIRECTION_LABELS[value],
  }));

  readonly #model = linkedSignal<
    { currencies: readonly Currency[]; start: RecordStart; cell: number | null },
    RecordDraft
  >({
    source: () => ({
      currencies: this.currencies(),
      start: this.start(),
      cell: this.unsettledCellId(),
    }),
    computation: ({ currencies, start, cell }) => {
      return {
        occurredOn: start.occurredOn,
        amount: start.amount,
        refund: false,
        currency:
          (currencies.find((c) => c.code === DEFAULT_CURRENCY) ?? currencies[0])?.code ?? '',
        direction: DEFAULT_DIRECTION,
        label: '',
        storageId: '',
        block: start.block,
        labels: [],
        ...(cell === null ? this.#restoredDraft() : undefined),
      };
    },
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
        ? { kind: 'label', message: `Keep the text to ${MAX_LABEL_LENGTH} characters.` }
        : undefined,
    );
    validate(path.block, ({ value }) => {
      const block = value().trim();
      if (block === NO_BLOCK)
        return { kind: 'block', message: `'${NO_BLOCK}' is not a block name.` };
      return block.length > MAX_BLOCK_LENGTH
        ? { kind: 'block', message: `Keep the block to ${MAX_BLOCK_LENGTH} characters.` }
        : undefined;
    });
  });

  readonly #problem = linkedSignal<AlertSource<RecordDraft>, ApiProblem | undefined>({
    source: () => [this.#model(), undefined],
    computation: alertAfterChange,
  });

  protected readonly labels = computed(() => this.#model().labels);
  protected readonly showStorage = computed(() =>
    STORAGE_DIRECTIONS.includes(this.#model().direction),
  );
  protected readonly isTransfer = computed(() => this.#model().direction === 'transfer');

  protected readonly dateError = this.#firstError(() => this.form.occurredOn());
  protected readonly amountError = this.#firstError(() => this.form.amount());
  protected readonly labelError = this.#firstError(() => this.form.label());
  protected readonly blockError = this.#firstError(() => this.form.block());

  protected readonly formError = computed(() => {
    const problem = this.#problem();
    if (!problem) return undefined;
    return problem.code === 'network' ? CONNECTION_LOST_TEXT : problemMessage(problem);
  });

  #firstError(field: () => { touched(): boolean; errors(): readonly { message?: string }[] }) {
    return computed(() => {
      const state = field();
      return state.touched() ? state.errors()[0]?.message : undefined;
    });
  }

  /** The draft a 401 left behind, read once: it is cleared from storage on read. */
  #restoredDraft(): RecordDraft | undefined {
    this.#restored ??= {
      draft: this.#userId === undefined ? undefined : this.#drafts.take(this.#userId),
    };
    return this.#restored.draft;
  }

  protected setLabels(labels: readonly string[]): void {
    this.#model.update((model) => ({ ...model, labels: [...labels] }));
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    void submit(this.form, {
      action: async () => {
        this.#problem.set(undefined);
        this.#saveDraft();
        try {
          const record = await this.#api.create(this.#newRecord());
          this.#drafts.clear();
          this.created.emit(record);
        } catch (error) {
          const problem = asApiProblem(error);
          // A 401 sends the user to log in; the draft brings the record back after.
          if (problem.code !== 'unauthenticated') this.#drafts.clear();
          this.#problem.set(problem);
        }
        return undefined;
      },
      onInvalid: () => focusFirstInvalid(this.#host.nativeElement, this.#injector),
    });
  }

  #saveDraft(): void {
    if (this.#userId !== undefined && this.unsettledCellId() === null) {
      this.#drafts.save(this.#userId, this.#model());
    }
  }

  #newRecord(): NewRecord {
    const { occurredOn, amount, refund, currency, direction, label, storageId, block, labels } =
      this.#model();
    const parsed = parseAmount(amount, this.#exponent());
    if (!parsed.ok) throw new Error('amount validated before submit');
    const cell = this.unsettledCellId();
    const record: NewRecord = {
      occurredOn,
      amountMinor: refund ? -parsed.minor : parsed.minor,
      currency,
      direction,
      category: block.trim() === '' ? null : block.trim(),
      labels,
      ...(this.showStorage() && storageId !== '' ? { storageId: Number(storageId) } : {}),
      ...(cell === null ? {} : { unsettledCellId: cell }),
    };
    const trimmed = label.trim();
    return trimmed ? { ...record, label: trimmed } : record;
  }
}
