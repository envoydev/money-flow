import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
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
import { NamesApi } from '../../core/api/names-api';
import { RecordsApi } from '../../core/api/records-api';
import { NO_NAME } from '../../core/api/records-query';
import { ReferenceApi, exponentOf } from '../../core/api/reference-api';
import { SavingsApi } from '../../core/api/savings-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { formatDay } from '../../core/dates';
import { flowOf } from '../../core/flow';
import { focusAfterRender, focusFirstInvalid } from '../../core/focus';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { LabelsField } from '../../core/labels-field/labels-field';
import { anyFailed, reloadFailed } from '../../core/load-failed/failed-reads';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { amountErrorText, formatMinor, formatMoney, parseAmount } from '../../core/money';
import { BackLink } from '../../core/page-header/back-link';
import { paidFromOf, paidFromValue, savingTitle, savingsIn } from '../../core/paid-from';
import { periodTitle } from '../../core/period/period';
import { positiveId } from '../../core/positive-id';
import {
  categoryFromText,
  categoryText,
  categoryTitle,
  isSharedTitle,
  withoutSavings,
} from '../../core/category-name/category-text';
import { ShownNames } from '../../core/category-name/shown-names';
import { lastValue } from '../../core/last-value';
import { LocalDay } from '../../core/local-day';
import { RecordsChanged, injectReloadOnChange } from '../../core/records-changed';
import { TRANSACTION_MESSAGES } from './transaction.messages';

const LIST_PATH = '/transactions';
const DIRECTIONS_WITH_ACCOUNT: readonly Direction[] = ['spend', 'income', 'transfer'];

/** A move holds its own two accounts; of the sheet records only a spend that no saving paid takes one. */
function picksAccount(record: MoneyRecord): boolean {
  if (record.fromSheet) return record.direction === 'spend' && record.saving === null;
  return DIRECTIONS_WITH_ACCOUNT.includes(record.direction) && record.moveId === null;
}

interface TransactionModel {
  amount: string;
  day: string;
  note: string;
  /** The account or the saving, as `paidFromValue` writes it. */
  paidFrom: string;
  category: string;
  labels: string[];
  counted: boolean;
  cameBack: boolean;
}

interface ModelSource {
  readonly record: MoneyRecord | undefined;
  readonly exponent: number | undefined;
  readonly category: string;
}

type Correction = Pick<
  Classification,
  'occurredOn' | 'amountMinor' | 'note' | 'storageId' | 'saving'
>;

function toModel({ record, exponent, category }: ModelSource): TransactionModel {
  return {
    amount:
      record === undefined || exponent === undefined
        ? ''
        : formatMinor(Math.abs(record.amountMinor), exponent),
    day: record?.occurredOn ?? '',
    note: record?.note ?? '',
    paidFrom: record === undefined ? '' : paidFromValue(record),
    category,
    labels: [...(record?.labels ?? [])],
    // Money that came back never counts; with that mark off, the record counts again.
    counted: record === undefined || record.counted || record.cameBack,
    cameBack: record?.cameBack ?? false,
  };
}

/** A field the user changed keeps its text; any other follows the source. */
function rebased(
  typed: TransactionModel,
  before: TransactionModel,
  after: TransactionModel,
): TransactionModel {
  const pick = <K extends keyof TransactionModel>(key: K): TransactionModel[K] =>
    JSON.stringify(typed[key]) === JSON.stringify(before[key]) ? after[key] : typed[key];
  return {
    amount: pick('amount'),
    day: pick('day'),
    note: pick('note'),
    paidFrom: pick('paidFrom'),
    category: pick('category'),
    labels: pick('labels'),
    counted: pick('counted'),
    cameBack: pick('cameBack'),
  };
}

/** A resource wraps a rejection that is not an Error; the problem sits in its cause. */
function problemOf(error: unknown): ApiProblem | undefined {
  if (isApiProblem(error)) return error;
  return error instanceof Error && isApiProblem(error.cause) ? error.cause : undefined;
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
    LoadFailed,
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
  readonly #namesApi = inject(NamesApi);
  readonly #reference = inject(ReferenceApi);
  readonly #savingsApi = inject(SavingsApi);
  readonly #injector = inject(Injector);
  readonly #destroyRef = inject(DestroyRef);
  readonly #i18n = inject(I18n);
  protected readonly core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(TRANSACTION_MESSAGES);
  readonly #params = toSignal(inject(ActivatedRoute).paramMap);
  /** The list as the user left it, with its search and filters. */
  readonly #listBefore = listBefore(this.#router);

  readonly #recordId = computed(() => positiveId(this.#params()?.get('id')));

  readonly #currencies = resource({ loader: () => this.#reference.currencies() });
  readonly #storages = resource({ loader: () => this.#reference.storages() });
  readonly #names = resource({ loader: () => this.#namesApi.names() });
  readonly #record = resource({
    params: () => this.#recordId(),
    loader: ({ params }) => this.#records.get(params),
  });
  readonly #today = inject(LocalDay).day;
  readonly #savings = resource({
    params: () => this.#savingsDay(),
    loader: ({ params }) => this.#savingsApi.list(params),
  });
  readonly #lastSavings = lastValue(this.#savings, this.#recordId);
  readonly #lastNames = lastValue(this.#names);
  readonly #nameTexts = inject(ShownNames).texts;

  protected readonly labelNames = computed(() => this.#lastNames()?.labels ?? []);
  readonly #loaded = computed(() => (this.#record.hasValue() ? this.#record.value() : undefined));

  /** Undefined where no saving can be picked: only a spend made in the app can change the place that paid. */
  readonly #savingsDay = computed(() => {
    const record = this.#loaded();
    if (record?.direction !== 'spend' || record.fromSheet || record.moveId !== null) {
      return undefined;
    }
    const today = this.#today();
    return record.periodStart > today ? record.periodStart : today;
  });

  protected readonly list = computed(
    () =>
      this.#listBefore ??
      this.#router.createUrlTree([LIST_PATH], {
        queryParams: { period: this.#loaded()?.periodStart },
      }),
  );

  protected readonly notFound = computed(
    () => this.#recordId() === undefined || problemOf(this.#record.error())?.code === 'not_found',
  );
  protected readonly failed = computed(
    () =>
      anyFailed(this.#currencies, this.#storages, this.#record) ||
      (this.#lastNames() === undefined && anyFailed(this.#names)) ||
      (this.#lastSavings() === undefined && anyFailed(this.#savings)),
  );

  readonly #categories = computed(() => {
    const categories = this.#lastNames()?.categories ?? [];
    const record = this.#loaded();
    if (record?.direction === 'transfer') return categories;
    return [
      ...withoutSavings(categories),
      ...categories.filter(({ kind, name }) => kind === 'savings' && name === record?.category),
    ];
  });
  protected readonly categoryTexts = computed(() =>
    this.#categories().map(({ name }) => categoryText(name, this.#categories(), this.#nameTexts())),
  );

  readonly #exponent = computed(() => {
    const record = this.#loaded();
    if (record === undefined || !this.#currencies.hasValue()) return undefined;
    return exponentOf(this.#currencies.value().items, record.currency);
  });

  /** The record with what the page needs to draw it; undefined until everything has loaded. */
  protected readonly view = computed(() => {
    const record = this.#loaded();
    const exponent = this.#exponent();
    if (
      record === undefined ||
      exponent === undefined ||
      !this.#storages.hasValue() ||
      this.#lastNames() === undefined ||
      (this.#savingsDay() !== undefined && this.#lastSavings() === undefined)
    ) {
      return undefined;
    }
    const m = this.m();
    const core = this.core();
    const storages = this.#storages.value().items;
    const stored = storages.find((s) => s.id === record.storageId);
    const savings = this.#savingsToPick(record);
    const isSheetSpend = record.fromSheet && record.direction === 'spend';
    const asksFromWhere = record.saving !== null || savings.length > 0 || isSheetSpend;
    return {
      record,
      amount: formatMoney(Math.abs(record.amountMinor), exponent, record.currency),
      flowKey: flowOf(record.direction, record.amountMinor),
      flow: core.flows[flowOf(record.direction, record.amountMinor)],
      kind: core.directions[record.direction],
      day: record.occurredOn === null ? m.noDay : formatDay(record.occurredOn, core),
      period: periodTitle(record.periodStart, core),
      note: record.note ?? '',
      category:
        record.category === null
          ? ''
          : categoryText(record.category, this.#categories(), this.#nameTexts()),
      account:
        record.saving === null
          ? (stored?.name ?? m.noAccount)
          : categoryTitle(record.saving, this.#nameTexts()),
      hasAccount: DIRECTIONS_WITH_ACCOUNT.includes(record.direction),
      picksAccount: picksAccount(record),
      // A closed account may have paid an old spend of a sheet.
      accounts: storages.filter(
        (s: Storage) => record.fromSheet || !s.archived || s.id === record.storageId,
      ),
      accountLabel: asksFromWhere ? m.paidFrom : m.account,
      savings,
      confirmText: record.moveId === null ? m.deleteOne : m.deleteMove,
    };
  });

  /** Whether the field still holds the account that the import guessed. */
  protected readonly accountGuessed = computed(() => {
    const record = this.#loaded();
    return record?.storageGuessed === true && this.#model().paidFrom === paidFromValue(record);
  });

  /** The savings in the currency of the record, and the one that paid it. */
  #savingsToPick(record: MoneyRecord): { readonly value: string; readonly title: string }[] {
    const names = new Set(savingsIn(this.#lastSavings()?.items ?? [], record.currency));
    if (record.saving !== null) names.add(record.saving);
    const categories = this.#lastNames()?.categories ?? [];
    return [...names].map((saving) => ({
      value: paidFromValue({ storageId: null, saving }),
      title: savingTitle(saving, categories, this.#nameTexts()),
    }));
  }

  protected readonly lockedText = computed(() => {
    const record = this.#loaded();
    if (record?.moveId != null) return this.m().lockedMove;
    return record?.fromSheet ? this.m().lockedSheet : '';
  });

  /**
   * A new read of the names leaves the typed text alone; a category the user has not touched
   * still follows its stored one into the language picked.
   */
  readonly #model = linkedSignal<ModelSource, TransactionModel>({
    source: () => ({
      record: this.view()?.record,
      exponent: this.#exponent(),
      category: this.view()?.category ?? '',
    }),
    computation: (source, previous) =>
      previous &&
      previous.source.record?.id === source.record?.id &&
      previous.source.exponent === source.exponent
        ? rebased(previous.value, toModel(previous.source), toModel(source))
        : toModel(source),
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
  protected readonly error = signal('');

  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly labelsField = viewChild(LabelsField);
  private readonly deleteButtonRef = viewChild<string, ElementRef<HTMLButtonElement>>(
    'deleteButton',
    { read: ElementRef },
  );
  private readonly confirmButtonRef = viewChild<string, ElementRef<HTMLButtonElement>>(
    'confirmButton',
    { read: ElementRef },
  );

  constructor() {
    injectReloadOnChange(this.#names, this.#savings);
  }

  protected retry(): void {
    reloadFailed(this.#currencies, this.#storages, this.#names, this.#record, this.#savings);
  }

  protected setLabels(labels: readonly string[]): void {
    this.#model.update((value) => ({ ...value, labels: [...labels] }));
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const view = this.view();
    if (view === undefined || this.saving()) return;
    if (this.labelsField()?.takePending() === false) {
      focusAfterRender(this.#host.nativeElement, this.#injector, '#transaction-labels');
      return;
    }
    const category = categoryFromText(
      this.#model().category,
      this.#categories(),
      this.#nameTexts(),
    );
    if (category === NO_NAME) {
      this.error.set(this.m().notCategoryName(NO_NAME));
      return;
    }
    if (isSharedTitle(this.#model().category, this.#categories(), this.#nameTexts())) {
      this.error.set(this.core().sharedCategory);
      return;
    }
    const correcting = this.lockedText() === '';
    if (correcting && (this.amountError() !== undefined || this.dayError() !== undefined)) {
      this.submitted.set(true);
      focusFirstInvalid(this.#host.nativeElement, this.#injector);
      return;
    }
    this.saving.set(true);
    this.error.set('');
    try {
      const saved = await this.#records.patch(view.record.id, {
        category: category === '' ? null : category,
        labels: this.#model().labels,
        counted: this.#model().counted && !this.#model().cameBack,
        cameBack: this.#model().cameBack,
        ...(correcting ? this.#correction(view.record) : {}),
        ...(view.picksAccount ? this.#newPlace(view.record) : {}),
      });
      this.#changed.notify();
      const moved = saved.periodStart !== view.record.periodStart;
      // The page stays when the list does not load.
      if (this.#recordId() === view.record.id) this.#record.set(saved);
      await this.#toList(this.m().saved, moved ? this.#listAt(saved.periodStart) : this.list());
    } catch (error) {
      const problem = asApiProblem(error);
      this.error.set(problemMessage(problem, this.core()));
      // A lost answer can hide a saved change.
      if (problem.code === 'network') {
        this.#changed.notify();
        await this.#readAgain(view.record.id);
      }
    } finally {
      this.saving.set(false);
    }
  }

  /** Later edits are compared with what the server holds now. */
  async #readAgain(id: number): Promise<void> {
    if (this.#destroyRef.destroyed) return;
    // When this read fails too, the form keeps the record it has; the save error is on screen.
    const fresh = await this.#records.get(id).catch(() => undefined);
    if (fresh !== undefined && this.#recordId() === id) this.#record.set(fresh);
  }

  protected askToDelete(): void {
    this.confirming.set(true);
    afterNextRender(() => this.confirmButtonRef()?.nativeElement.focus(), {
      injector: this.#injector,
    });
  }

  protected cancelDelete(): void {
    if (!this.deleting()) this.#closeConfirm();
  }

  #closeConfirm(): void {
    this.confirming.set(false);
    afterNextRender(() => this.deleteButtonRef()?.nativeElement.focus(), {
      injector: this.#injector,
    });
  }

  protected async confirmDelete(): Promise<void> {
    const record = this.#loaded();
    if (record === undefined || this.deleting()) return;
    this.deleting.set(true);
    this.error.set('');
    try {
      await this.#remove(record.id);
      this.#changed.notify();
      const notice = record.moveId === null ? this.m().deletedOne : this.m().deletedMove;
      await this.#toList(notice, this.list());
    } catch (error) {
      this.error.set(problemMessage(asApiProblem(error), this.core()));
      if (!this.#destroyRef.destroyed) this.#closeConfirm();
    } finally {
      this.deleting.set(false);
    }
  }

  /** A lost answer leaves open whether the record is gone, so it is read again. */
  async #remove(id: number): Promise<void> {
    try {
      await this.#records.remove(id);
    } catch (error) {
      const problem = asApiProblem(error);
      // Gone already, as after a lost answer that had deleted it.
      if (problem.reason === 'record_missing') return;
      if (problem.code !== 'network') throw error;
      const gone = await this.#records.get(id).then(
        () => false,
        (readError: unknown) => asApiProblem(readError).reason === 'record_missing',
      );
      if (gone) return;
      this.#changed.notify();
      throw error;
    }
  }

  /** The list on the period a saved record moved to; a search in all dates shows it already. */
  #listAt(period: string): UrlTree {
    const list = this.list();
    const { month: _month, ...query } = list.queryParams;
    if (query['q'] && !query['period']) return list;
    return this.#router.createUrlTree([LIST_PATH], { queryParams: { ...query, period } });
  }

  async #toList(notice: string, list: UrlTree): Promise<void> {
    // The user went elsewhere while the answer was on its way.
    if (this.#destroyRef.destroyed) return;
    await this.#router.navigateByUrl(list, { state: { notice } });
  }

  /** Only what differs from the saved record: the server refuses a correction on some records. */
  #correction(record: MoneyRecord): Correction {
    const model = this.#model();
    const parsed = parseAmount(model.amount, this.#exponent() ?? 0);
    const stored = Math.abs(record.amountMinor);
    const note = model.note.trim();
    return {
      ...(parsed.ok && parsed.minor !== stored
        ? { amountMinor: record.amountMinor < 0 ? -parsed.minor : parsed.minor }
        : {}),
      ...(model.day !== '' && model.day !== record.occurredOn ? { occurredOn: model.day } : {}),
      ...(note !== (record.note ?? '') ? { note: note === '' ? null : note } : {}),
    };
  }

  /** The account or the saving that the user picked in place of the stored one. */
  #newPlace(record: MoneyRecord): Correction {
    const { storageId, saving } = paidFromOf(this.#model().paidFrom);
    return {
      ...(storageId !== record.storageId ? { storageId } : {}),
      ...(saving !== record.saving ? { saving } : {}),
    };
  }
}
