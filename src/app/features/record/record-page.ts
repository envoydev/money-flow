import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormField, form } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { asApiProblem, problemMessage } from '../../core/api/api-error';
import type { MoneyRecord, PeriodList, UnsettledCell } from '../../core/api/api-types';
import { PeriodsApi } from '../../core/api/periods-api';
import { NO_BLOCK } from '../../core/api/records-query';
import { ReferenceApi } from '../../core/api/reference-api';
import { WorkbookApi } from '../../core/api/workbook-api';
import { formatDay, isDay, localToday } from '../../core/dates';
import { CORE_MESSAGES } from '../../core/core.messages';
import { flowOf } from '../../core/flow';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { formatMoney, parseAmount } from '../../core/money';
import { blockTitle, periodTitle, selectedStart } from '../../core/period/period';
import { LabelsField } from './labels-field';
import { RecordForm, type RecordStart } from './record-form';
import { RECORD_PAGE_MESSAGES } from './record-page.messages';
import { RecordsApi } from './records-api';

const DEFAULT_CURRENCY = 'UAH';

/** Navigation state the block page reads to say a record was deleted. */
export interface RecordNotice {
  readonly notice: string;
}

function positiveId(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || !/^[1-9]\d{0,15}$/.test(raw)) return null;
  return Number(raw);
}

@Component({
  selector: 'app-record-page',
  imports: [
    FormField,
    LabelsField,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    RecordForm,
    RouterLink,
  ],
  providers: [provideFormFieldDefaults()],
  templateUrl: './record-page.html',
  styleUrl: './record-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordPage {
  readonly #router = inject(Router);
  readonly #records = inject(RecordsApi);
  readonly #periodsApi = inject(PeriodsApi);
  readonly #workbook = inject(WorkbookApi);
  readonly #reference = inject(ReferenceApi);
  readonly #injector = inject(Injector);
  readonly #i18n = inject(I18n);
  protected readonly core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(RECORD_PAGE_MESSAGES);
  readonly #route = inject(ActivatedRoute);
  readonly #params = toSignal(this.#route.paramMap);
  readonly #query = toSignal(this.#route.queryParamMap);

  /** The record shown, or null on /records/new. */
  readonly #recordId = computed(() => positiveId(this.#params()?.get('id')));
  readonly #cellId = computed(() =>
    this.#recordId() === null ? positiveId(this.#query()?.get('cell')) : null,
  );
  protected readonly mode = computed(() => {
    if (this.#params()?.has('id')) return 'record';
    return this.#cellId() === null ? 'new' : 'cell';
  });

  readonly #currencies = resource({ loader: () => this.#reference.currencies() });
  readonly #storages = resource({ loader: () => this.#reference.storages() });
  readonly #names = resource({ loader: () => this.#periodsApi.names() });
  readonly #periods = resource({
    params: () => (this.mode() === 'new' ? localToday() : undefined),
    loader: ({ params }) => this.#periodsApi.periods(params),
  });
  readonly #cell = resource({
    params: () => this.#cellId() ?? undefined,
    loader: ({ params }) => this.#workbook.cell(params),
  });
  readonly #record = resource({
    params: () => this.#recordId() ?? undefined,
    loader: ({ params }) => this.#records.get(params),
  });

  protected readonly currencies = computed(() =>
    this.#currencies.hasValue() ? this.#currencies.value().items : [],
  );
  protected readonly storages = computed(() =>
    this.#storages.hasValue() ? this.#storages.value().items : [],
  );
  protected readonly blockNames = computed(() =>
    this.#names.hasValue() ? this.#names.value().blocks : [],
  );
  protected readonly labelNames = computed(() =>
    this.#names.hasValue() ? this.#names.value().labels : [],
  );
  protected readonly cell = computed(() =>
    this.#cell.hasValue() ? this.#cell.value() : undefined,
  );
  protected readonly record = computed(() =>
    this.#record.hasValue() ? this.#record.value() : undefined,
  );
  protected readonly cellId = this.#cellId;

  protected readonly noSuchRecord = computed(
    () => this.mode() === 'record' && this.#recordId() === null,
  );
  protected readonly failed = computed(
    () =>
      this.#currencies.error() !== undefined ||
      this.#periods.error() !== undefined ||
      this.#cell.error() !== undefined ||
      this.#record.error() !== undefined,
  );

  /** Where the new-record form starts; undefined until what it needs has loaded. */
  protected readonly start = computed<RecordStart | undefined>(() => {
    if (this.currencies().length === 0) return undefined;
    if (this.mode() === 'cell') {
      const cell = this.cell();
      return cell === undefined ? undefined : this.#cellStart(cell);
    }
    const list = this.#periods.hasValue() ? this.#periods.value() : undefined;
    return list === undefined ? undefined : this.#newStart(list);
  });

  protected readonly title = computed(() => {
    switch (this.mode()) {
      case 'record':
        return this.m().record;
      case 'cell':
        return this.m().recordCell;
      default:
        return this.m().addRecord;
    }
  });

  protected readonly shown = computed(() => {
    const record = this.record();
    if (record === undefined) return undefined;
    const exponent = this.currencies().find((c) => c.code === record.currency)?.exponent;
    const m = this.m();
    const core = this.core();
    const minor = Math.abs(record.amountMinor);
    return {
      amount:
        exponent === undefined
          ? `${minor} ${record.currency}`
          : formatMoney(minor, exponent, record.currency),
      day: record.occurredOn === null ? m.noDay : formatDay(record.occurredOn, core),
      period: periodTitle(record.periodStart, core),
      flow: core.flows[flowOf(record.direction, record.amountMinor)],
      kind: core.directions[record.direction],
      text: record.label,
      backLabel: m.backTo(blockTitle(record.category, core)),
      confirmText: record.moveId === null ? m.deleteRecord : m.deleteMove,
    };
  });

  readonly #classification = linkedSignal<
    MoneyRecord | undefined,
    { block: string; labels: string[]; counted: boolean }
  >({
    source: this.record,
    computation: (record) => ({
      block: record?.category ?? '',
      labels: [...(record?.labels ?? [])],
      counted: record?.counted ?? true,
    }),
  });
  protected readonly classification = form(this.#classification);
  protected readonly labels = computed(() => this.#classification().labels);
  protected readonly saving = signal(false);
  protected readonly confirming = signal(false);
  protected readonly deleting = signal(false);
  protected readonly problem = signal('');

  private readonly deleteButtonRef = viewChild<string, ElementRef<HTMLButtonElement>>(
    'deleteButton',
    {
      read: ElementRef,
    },
  );
  private readonly confirmButtonRef = viewChild<string, ElementRef<HTMLButtonElement>>(
    'confirmButton',
    {
      read: ElementRef,
    },
  );

  protected setLabels(labels: readonly string[]): void {
    this.#classification.update((value) => ({ ...value, labels: [...labels] }));
  }

  protected async onCreated(record: MoneyRecord): Promise<void> {
    if (this.mode() === 'cell') {
      await this.#router.navigateByUrl('/unsettled');
      return;
    }
    await this.#openBlock(record.category, record.periodStart);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const record = this.record();
    if (record === undefined || this.saving()) return;
    const block = this.#classification().block.trim();
    if (block === NO_BLOCK) {
      this.problem.set(this.m().notCategoryName(NO_BLOCK));
      return;
    }
    this.saving.set(true);
    this.problem.set('');
    try {
      const saved = await this.#records.patch(record.id, {
        category: block === '' ? null : block,
        labels: this.#classification().labels,
        counted: this.#classification().counted,
      });
      await this.#openBlock(saved.category, saved.periodStart);
    } catch (error) {
      this.problem.set(problemMessage(asApiProblem(error), this.core()));
    } finally {
      this.saving.set(false);
    }
  }

  protected askToDelete(): void {
    this.confirming.set(true);
    afterNextRender(() => this.confirmButtonRef()?.nativeElement.focus(), {
      injector: this.#injector,
    });
  }

  protected cancelDelete(): void {
    this.confirming.set(false);
    afterNextRender(() => this.deleteButtonRef()?.nativeElement.focus(), {
      injector: this.#injector,
    });
  }

  protected async confirmDelete(): Promise<void> {
    const record = this.record();
    if (record === undefined || this.deleting()) return;
    this.deleting.set(true);
    this.problem.set('');
    try {
      await this.#records.remove(record.id);
      await this.#openBlock(record.category, record.periodStart, { notice: this.m().deleted });
    } catch (error) {
      this.confirming.set(false);
      this.problem.set(problemMessage(asApiProblem(error), this.core()));
    } finally {
      this.deleting.set(false);
    }
  }

  #openBlock(category: string | null, period: string, state?: RecordNotice): Promise<boolean> {
    return this.#router.navigate(['/block', category ?? NO_BLOCK], {
      queryParams: { period },
      ...(state === undefined ? {} : { state: { ...state } }),
    });
  }

  #newStart(list: PeriodList): RecordStart {
    const query = this.#query();
    const today = localToday();
    const start = selectedStart({ period: query?.get('period') ?? undefined }, list) ?? today;
    const end =
      list.periods.find((period) => period.start === start)?.end ??
      (list.current.start === start ? list.current.end : undefined);
    const inPeriod = end !== undefined && start <= today && today <= end;
    return {
      occurredOn: inPeriod ? today : start,
      block: query?.get('block') ?? '',
      amount: '',
    };
  }

  #cellStart(cell: UnsettledCell): RecordStart {
    const currency =
      this.currencies().find((c) => c.code === DEFAULT_CURRENCY) ?? this.currencies()[0];
    const seen = cell.seen?.trim() ?? '';
    const isAmount =
      currency !== undefined && seen !== '' && parseAmount(seen, currency.exponent).ok;
    return {
      occurredOn:
        cell.periodStart !== null && isDay(cell.periodStart) ? cell.periodStart : localToday(),
      block: '',
      amount: isAmount ? seen : '',
    };
  }
}
