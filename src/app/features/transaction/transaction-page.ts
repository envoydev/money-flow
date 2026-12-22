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
import { ActivatedRoute, Router, UrlTree } from '@angular/router';
import {
  asApiProblem,
  isApiProblem,
  problemMessage,
  type ApiProblem,
} from '../../core/api/api-error';
import type { Classification, Direction, MoneyRecord, Storage } from '../../core/api/api-types';
import { PeriodsApi } from '../../core/api/periods-api';
import { RecordsApi } from '../../core/api/records-api';
import { NO_BLOCK } from '../../core/api/records-query';
import { ReferenceApi } from '../../core/api/reference-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { formatDay } from '../../core/dates';
import { flowOf } from '../../core/flow';
import { focusFirstInvalid } from '../../core/focus';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { LabelsField } from '../../core/labels-field/labels-field';
import { amountErrorText, formatMinor, formatMoney, parseAmount } from '../../core/money';
import { BackLink } from '../../core/page-header/back-link';
import {
  categoryFromText,
  categoryText,
  periodTitle,
  withoutSavings,
} from '../../core/period/period';
import { RecordsChanged } from '../../core/records-changed';
import { TRANSACTION_MESSAGES } from './transaction.messages';

const LIST_PATH = '/transactions';
const DIRECTIONS_WITH_ACCOUNT: readonly Direction[] = ['spend', 'income', 'transfer'];

interface TransactionModel {
  amount: string;
  day: string;
  note: string;
  storageId: string;
  category: string;
  labels: string[];
  counted: boolean;
}

type Correction = Pick<Classification, 'occurredOn' | 'amountMinor' | 'label' | 'storageId'>;

/** A resource wraps a rejection that is not an Error; the problem sits in its cause. */
function problemOf(error: unknown): ApiProblem | undefined {
  if (isApiProblem(error)) return error;
  return error instanceof Error && isApiProblem(error.cause) ? error.cause : undefined;
}

function positiveId(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || !/^[1-9]\d{0,15}$/.test(raw)) return null;
  return Number(raw);
}

function listBefore(router: Router): UrlTree | undefined {
  const url = router.currentNavigation()?.previousNavigation?.finalUrl;
  return url && router.serializeUrl(url).split('?', 1)[0] === LIST_PATH ? url : undefined;
}

@Component({
  selector: 'app-transaction-page',
  imports: [
    BackLink,
    FormField,
    LabelsField,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
  ],
  providers: [provideFormFieldDefaults()],
  templateUrl: './transaction-page.html',
  styleUrl: './transaction-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransactionPage {
  readonly #router = inject(Router);
  readonly #records = inject(RecordsApi);
  readonly #changed = inject(RecordsChanged);
  readonly #periodsApi = inject(PeriodsApi);
  readonly #reference = inject(ReferenceApi);
  readonly #injector = inject(Injector);
  readonly #i18n = inject(I18n);
  protected readonly core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(TRANSACTION_MESSAGES);
  readonly #params = toSignal(inject(ActivatedRoute).paramMap);
  /** The list as the user left it, with its search and filters. */
  readonly #listBefore = listBefore(this.#router);

  readonly #recordId = computed(() => positiveId(this.#params()?.get('id')));

  readonly #currencies = resource({ loader: () => this.#reference.currencies() });
  readonly #storages = resource({ loader: () => this.#reference.storages() });
  readonly #names = resource({ loader: () => this.#periodsApi.names() });
  readonly #record = resource({
    params: () => this.#recordId() ?? undefined,
    loader: ({ params }) => this.#records.get(params),
  });

  protected readonly labelNames = computed(() =>
    this.#names.hasValue() ? this.#names.value().labels : [],
  );
  readonly #loaded = computed(() => (this.#record.hasValue() ? this.#record.value() : undefined));

  protected readonly list = computed(
    () =>
      this.#listBefore ??
      this.#router.createUrlTree([LIST_PATH], {
        queryParams: { period: this.#loaded()?.periodStart },
      }),
  );

  protected readonly notFound = computed(
    () => this.#recordId() === null || problemOf(this.#record.error())?.code === 'not_found',
  );
  protected readonly failed = computed(
    () =>
      this.#currencies.error() !== undefined ||
      this.#storages.error() !== undefined ||
      this.#record.error() !== undefined,
  );

  readonly #categories = computed(() => {
    const names = this.#names.hasValue() ? this.#names.value().blocks : [];
    return this.#loaded()?.direction === 'transfer' ? names : withoutSavings(names);
  });
  protected readonly categoryTexts = computed(() =>
    this.#categories().map((name) => categoryText(name, this.#categories(), this.core())),
  );

  readonly #exponent = computed(() => {
    const record = this.#loaded();
    if (record === undefined || !this.#currencies.hasValue()) return undefined;
    return this.#currencies.value().items.find((c) => c.code === record.currency)?.exponent;
  });

  /** The record with what the page needs to draw it; undefined until everything has loaded. */
  protected readonly view = computed(() => {
    const record = this.#loaded();
    const exponent = this.#exponent();
    if (
      record === undefined ||
      exponent === undefined ||
      !this.#storages.hasValue() ||
      this.#names.isLoading()
    ) {
      return undefined;
    }
    const m = this.m();
    const core = this.core();
    const storages = this.#storages.value().items;
    const stored = storages.find((s) => s.id === record.storageId);
    return {
      record,
      amount: formatMoney(Math.abs(record.amountMinor), exponent, record.currency),
      flowKey: flowOf(record.direction, record.amountMinor),
      flow: core.flows[flowOf(record.direction, record.amountMinor)],
      kind: core.directions[record.direction],
      day: record.occurredOn === null ? m.noDay : formatDay(record.occurredOn, core),
      period: periodTitle(record.periodStart, core),
      note: record.label ?? '',
      category:
        record.category === null ? '' : categoryText(record.category, this.#categories(), core),
      account: stored?.name ?? m.noAccount,
      hasAccount: DIRECTIONS_WITH_ACCOUNT.includes(record.direction),
      accounts: storages.filter((s: Storage) => !s.archived || s.id === record.storageId),
      confirmText: record.moveId === null ? m.deleteOne : m.deleteMove,
    };
  });

  protected readonly lockedText = computed(() => {
    const record = this.#loaded();
    if (record?.moveId != null) return this.m().lockedMove;
    return record?.fromSheet ? this.m().lockedSheet : '';
  });

  readonly #model = linkedSignal({
    source: () => ({ record: this.view(), exponent: this.#exponent() }),
    computation: ({ record: view, exponent }): TransactionModel => ({
      amount:
        view === undefined || exponent === undefined
          ? ''
          : formatMinor(Math.abs(view.record.amountMinor), exponent),
      day: view?.record.occurredOn ?? '',
      note: view?.note ?? '',
      storageId: String(view?.record.storageId ?? ''),
      category: view?.category ?? '',
      labels: [...(view?.record.labels ?? [])],
      counted: view?.record.counted ?? true,
    }),
  });
  protected readonly fields = form(this.#model);
  protected readonly labels = computed(() => this.#model().labels);

  protected readonly submitted = signal(false);
  protected readonly amountError = computed(() => {
    const exponent = this.#exponent();
    return exponent === undefined
      ? undefined
      : amountErrorText(this.#model().amount, exponent, this.core());
  });
  protected readonly dayError = computed(() =>
    this.#model().day === '' && this.#loaded()?.occurredOn != null ? this.m().chooseDay : undefined,
  );

  protected readonly saving = signal(false);
  protected readonly confirming = signal(false);
  protected readonly deleting = signal(false);
  protected readonly problem = signal('');

  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly deleteButtonRef = viewChild<string, ElementRef<HTMLButtonElement>>(
    'deleteButton',
    { read: ElementRef },
  );
  private readonly confirmButtonRef = viewChild<string, ElementRef<HTMLButtonElement>>(
    'confirmButton',
    { read: ElementRef },
  );

  protected setLabels(labels: readonly string[]): void {
    this.#model.update((value) => ({ ...value, labels: [...labels] }));
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const view = this.view();
    if (view === undefined || this.saving()) return;
    const category = categoryFromText(this.#model().category, this.#categories(), this.core());
    if (category === NO_BLOCK) {
      this.problem.set(this.m().notCategoryName(NO_BLOCK));
      return;
    }
    const correcting = this.lockedText() === '';
    if (correcting && (this.amountError() !== undefined || this.dayError() !== undefined)) {
      this.submitted.set(true);
      focusFirstInvalid(this.#host.nativeElement, this.#injector);
      return;
    }
    this.saving.set(true);
    this.problem.set('');
    try {
      await this.#records.patch(view.record.id, {
        category: category === '' ? null : category,
        labels: this.#model().labels,
        counted: this.#model().counted,
        ...(correcting ? this.#correction(view.record) : {}),
      });
      this.#changed.notify();
      await this.#toList(this.m().saved);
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
    const record = this.#loaded();
    if (record === undefined || this.deleting()) return;
    this.deleting.set(true);
    this.problem.set('');
    try {
      await this.#records.remove(record.id);
      this.#changed.notify();
      await this.#toList(record.moveId === null ? this.m().deletedOne : this.m().deletedMove);
    } catch (error) {
      this.confirming.set(false);
      this.problem.set(problemMessage(asApiProblem(error), this.core()));
    } finally {
      this.deleting.set(false);
    }
  }

  async #toList(notice: string): Promise<void> {
    await this.#router.navigateByUrl(this.list(), { state: { notice } });
  }

  /** Only what differs from the saved record: the server refuses a correction on some records. */
  #correction(record: MoneyRecord): Correction {
    const model = this.#model();
    const parsed = parseAmount(model.amount, this.#exponent() ?? 0);
    const stored = Math.abs(record.amountMinor);
    const note = model.note.trim();
    const storageId = model.storageId === '' ? null : Number(model.storageId);
    return {
      ...(parsed.ok && parsed.minor !== stored
        ? { amountMinor: record.amountMinor < 0 ? -parsed.minor : parsed.minor }
        : {}),
      ...(model.day !== '' && model.day !== record.occurredOn ? { occurredOn: model.day } : {}),
      ...(note !== (record.label ?? '') ? { label: note === '' ? null : note } : {}),
      ...(storageId !== record.storageId ? { storageId } : {}),
    };
  }
}
