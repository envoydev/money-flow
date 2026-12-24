import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  resource,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormField, form, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import {
  type IconDefinition,
  faArrowDown,
  faArrowUp,
  faCreditCard,
  faEllipsis,
  faPiggyBank,
  faRightLeft,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { AddRequest, AddTab } from '../../core/add-opener';
import { ApiProblem, asApiProblem, problemMessage } from '../../core/api/api-error';
import {
  Category,
  Currency,
  Direction,
  MoneyRecord,
  NewRecord,
  Storage,
} from '../../core/api/api-types';
import { BudgetApi } from '../../core/api/budget-api';
import { NamesApi } from '../../core/api/names-api';
import { PeriodsApi } from '../../core/api/periods-api';
import { RecordsApi } from '../../core/api/records-api';
import { NO_NAME } from '../../core/api/records-query';
import { ReferenceApi, defaultCurrency, exponentOf } from '../../core/api/reference-api';
import { WorkbookApi } from '../../core/api/workbook-api';
import { Session } from '../../core/auth/session';
import { spentPercent } from '../../core/budget';
import { CORE_MESSAGES } from '../../core/core.messages';
import { isDay, localToday } from '../../core/dates';
import { focusAfterRender, focusFirstInvalid } from '../../core/focus';
import { AlertSource, alertAfterChange } from '../../core/form-alert';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { categoryIcon } from '../../core/icon/icons';
import { LabelsField } from '../../core/labels-field/labels-field';
import { SavingsApi } from '../../core/api/savings-api';
import { savingTitle } from '../../core/paid-from';
import { LastUsed } from '../../core/last-used';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { recordDay } from '../../core/period/period';
import { amountErrorText, formatAmount, formatMoney, parseAmount } from '../../core/money';
import {
  MAX_NAME,
  categoryFromText,
  categoryText,
  isSharedTitle,
  isTitledPot,
  withoutSavings,
} from '../../core/category-name/category-text';
import { ShownNames } from '../../core/category-name/shown-names';
import { ProgressRow } from '../../core/progress/progress-row';
import { RecordsChanged } from '../../core/records-changed';
import { AddDraft, AddDraftStore, AddKind } from './add-draft';
import { ADD_MESSAGES } from './add.messages';
import { budgetHint } from './budget-hint';
import { MoreOptions } from './more-options';
import { MoveTab, heldCurrency } from './move-tab';

const DEFAULT_CATEGORY = 'daily';
const INCOME_CATEGORY = 'income';
const INCOME: Category = { name: INCOME_CATEGORY, kind: 'sheet', icon: null, nameUk: null };
const CARRY_OVER_CATEGORY = 'carry_over';
const TILE_COUNT = 5;
const MAX_NOTE_LENGTH = 200;

interface Start {
  readonly currencies: readonly Currency[];
  readonly accounts: readonly Storage[];
  readonly categories: readonly Category[];
  readonly occurredOn: string;
  readonly amount: string;
}

/** Savings and pots are reached through Move or Other, never as a quick tile. */
function isTileCategory(category: Category): boolean {
  return (
    category.name !== INCOME_CATEGORY &&
    category.name !== CARRY_OVER_CATEGORY &&
    category.kind !== 'savings' &&
    !isTitledPot(category)
  );
}

/**
 * The form of a spend or an income. The caller gives the `request` and listens for `saved`
 * (a record was created) and `left` (the user closed the form); `dirty` tells whether
 * leaving would lose typed text.
 */
@Component({
  selector: 'app-add-form',
  imports: [
    FormField,
    Icon,
    LabelsField,
    LoadFailed,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    MoreOptions,
    MoveTab,
    ProgressRow,
  ],
  providers: [provideFormFieldDefaults()],
  templateUrl: './add-form.html',
  styleUrl: './add-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AddForm {
  readonly request = input.required<AddRequest>();
  readonly saved = output<MoneyRecord>();
  readonly left = output<void>();

  readonly #records = inject(RecordsApi);
  readonly #reference = inject(ReferenceApi);
  readonly #periodsApi = inject(PeriodsApi);
  readonly #namesApi = inject(NamesApi);
  readonly #workbook = inject(WorkbookApi);
  readonly #budgetApi = inject(BudgetApi);
  readonly #savingsApi = inject(SavingsApi);
  readonly #drafts = inject(AddDraftStore);
  readonly #lastUsed = inject(LastUsed);
  /** What the first saving chosen replaced; a kept draft does not know it. */
  #beforeSaving: Partial<Pick<AddDraft, 'currency' | 'accountId'>> = {};
  readonly #recordsChanged = inject(RecordsChanged);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(ADD_MESSAGES);
  readonly #userId = inject(Session).user()?.id;
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  #restored: { draft: AddDraft | undefined } | undefined;

  protected readonly closeIcon = faXmark;
  protected readonly otherIcon = faEllipsis;
  protected readonly accountIcon = faCreditCard;
  protected readonly savingIcon = faPiggyBank;

  readonly #currencies = resource({ loader: () => this.#reference.currencies() });
  readonly #storages = resource({ loader: () => this.#reference.storages() });
  readonly #names = resource({ loader: () => this.#namesApi.names() });
  readonly #savings = resource({ loader: () => this.#savingsApi.list(localToday()) });
  readonly #nameTexts = inject(ShownNames).texts;
  readonly #periods = resource({
    params: () => {
      const { period } = this.request();
      return period !== undefined && isDay(period) ? localToday() : undefined;
    },
    loader: ({ params }) => this.#periodsApi.periods(params),
  });
  readonly #cell = resource({
    params: () => this.request().cellId,
    loader: ({ params }) => this.#workbook.cell(params),
  });

  protected readonly failed = computed(
    () =>
      this.#currencies.error() !== undefined ||
      this.#storages.error() !== undefined ||
      this.#names.error() !== undefined ||
      this.#periods.error() !== undefined ||
      this.#cell.error() !== undefined,
  );

  /** A boolean, so names read again do not start the form afresh. */
  readonly #listIsSaving = computed(() => {
    const { fromList } = this.request();
    return (
      this.#names.hasValue() &&
      this.#names
        .value()
        .categories.some(({ name, kind }) => name === fromList && kind === 'savings')
    );
  });
  /** The request with the category of the list in its place: only the names tell whether it is a saving. */
  protected readonly asked = computed<AddRequest>(() => {
    const { fromList, ...request } = this.request();
    if (fromList === undefined) return this.request();
    return this.#listIsSaving()
      ? { ...request, tab: 'move', saving: fromList }
      : { ...request, category: fromList };
  });

  readonly #start = computed<Start | undefined>(() => {
    if (!this.#currencies.hasValue() || !this.#storages.hasValue() || !this.#names.hasValue()) {
      return undefined;
    }
    const { period, cellId } = this.request();
    const today = localToday();
    let occurredOn = today;
    let amount = '';
    const currencies = this.#currencies.value().items;
    if (cellId !== undefined) {
      if (!this.#cell.hasValue()) return undefined;
      const cell = this.#cell.value();
      if (cell.periodStart !== null && isDay(cell.periodStart)) occurredOn = cell.periodStart;
      const exponent = exponentOf(currencies, defaultCurrency(currencies.map((c) => c.code)));
      const seen = cell.seen?.trim() ?? '';
      if (exponent !== undefined && seen !== '' && parseAmount(seen, exponent).ok) {
        amount = seen;
      }
    } else if (period !== undefined && isDay(period)) {
      if (!this.#periods.hasValue()) return undefined;
      occurredOn = recordDay(this.#periods.value(), period, today);
    }
    return {
      currencies,
      accounts: this.#storages.value().items.filter((storage) => !storage.archived),
      categories: this.#names.value().categories,
      occurredOn,
      amount,
    };
  });

  readonly #used = computed(() =>
    this.#userId === undefined ? {} : this.#lastUsed.read(this.#userId),
  );

  /** The category the form filled in by itself; any other one is the user's. */
  readonly #givenCategory = linkedSignal<{ start: Start | undefined; request: AddRequest }, string>(
    {
      source: () => ({ start: this.#start(), request: this.asked() }),
      computation: ({ start, request }) =>
        start === undefined
          ? ''
          : this.#defaultCategory(
              request.tab === 'income' ? 'income' : 'spend',
              start.categories,
              request.category,
            ),
    },
  );

  readonly #model = linkedSignal<{ start: Start | undefined; request: AddRequest }, AddDraft>({
    source: () => ({ start: this.#start(), request: this.asked() }),
    computation: ({ start, request }) => {
      const kind: AddKind = request.tab === 'income' ? 'income' : 'spend';
      if (start === undefined) return this.#blank(kind);
      const wanted = request.account ?? this.#used().account;
      const account = start.accounts.find((candidate) => candidate.id === wanted);
      const initial: AddDraft = {
        kind,
        occurredOn: start.occurredOn,
        amount: start.amount,
        refund: false,
        currency:
          start.currencies.find((c) => c.code === request.currency)?.code ??
          heldCurrency(
            start.accounts,
            String(request.account),
            defaultCurrency(start.currencies.map((c) => c.code)),
          ),
        note: '',
        category: untracked(this.#givenCategory),
        accountId: account === undefined ? '' : String(account.id),
        saving: '',
        labels: [],
        counted: true,
        cameBack: false,
        notPaid: request.notPaid ?? false,
        leftOver: false,
      };
      return (request.cellId === undefined ? this.#restoredDraft() : undefined) ?? initial;
    },
  });

  readonly #exponent = computed(() => exponentOf(this.currencies(), this.#model().currency) ?? 0);

  protected readonly form = form(this.#model, (path) => {
    validate(path.occurredOn, ({ value }) =>
      value() ? undefined : { kind: 'date', message: this.m().chooseDate },
    );
    validate(path.amount, ({ value }) => {
      const message = amountErrorText(value(), this.#exponent(), this.#core());
      return message === undefined ? undefined : { kind: 'amount', message };
    });
    validate(path.note, ({ value }) =>
      value().trim().length > MAX_NOTE_LENGTH
        ? { kind: 'note', message: this.m().textTooLong(MAX_NOTE_LENGTH) }
        : undefined,
    );
    validate(path.category, ({ value, valueOf }) => {
      // The field is hidden then, and the record takes `carry_over`.
      if (valueOf(path.leftOver)) return undefined;
      const category = value().trim();
      if (category === NO_NAME) {
        return { kind: 'category', message: this.m().categoryReserved(NO_NAME) };
      }
      if (category === '' && this.#otherOpened()) {
        return { kind: 'category', message: this.m().categoryHint };
      }
      if (isSharedTitle(category, this.#spendCategories(), this.#nameTexts())) {
        return { kind: 'category', message: this.#core().sharedCategory };
      }
      return this.#storedCategory(category).length > MAX_NAME
        ? { kind: 'category', message: this.m().categoryTooLong(MAX_NAME) }
        : undefined;
    });
  });

  readonly #problem = linkedSignal<AlertSource<AddDraft>, ApiProblem | undefined>({
    source: () => [this.#model(), undefined],
    computation: alertAfterChange,
  });

  protected readonly ready = computed(() => this.#start() !== undefined);
  protected readonly currencies = computed(() => this.#start()?.currencies ?? []);
  protected readonly accounts = computed(() => this.#start()?.accounts ?? []);
  protected readonly categories = computed(() => this.#start()?.categories ?? []);
  protected readonly startDay = computed(() => this.#start()?.occurredOn ?? '');
  readonly #spendCategories = computed(() => withoutSavings(this.categories()));
  protected readonly categoryTexts = computed(() =>
    this.#spendCategories().map(({ name }) =>
      categoryText(name, this.#spendCategories(), this.#nameTexts()),
    ),
  );
  protected readonly labelNames = computed(() =>
    this.#names.hasValue() ? this.#names.value().labels : [],
  );
  protected readonly kind = computed(() => this.#model().kind);
  protected readonly category = computed(() => this.#model().category);
  protected readonly accountId = computed(() => this.#model().accountId);
  protected readonly labels = computed(() => this.#model().labels);
  protected readonly leftOver = computed(() => this.#model().leftOver);
  protected readonly currencyCode = computed(() => this.#model().currency);
  /** Opened from the start when it holds a mark the request already set. */
  protected readonly moreOpen = linkedSignal(() => this.asked().notPaid === true);
  readonly #otherOpened = signal(false);

  /** A workbook cell is settled by a spend or an income record, never by a move. */
  readonly #moveAllowed = computed(() => this.request().cellId === undefined);
  protected readonly moveOpen = linkedSignal(
    () => this.asked().tab === 'move' && this.#moveAllowed(),
  );
  protected readonly activeTab = computed<AddTab>(() => (this.moveOpen() ? 'move' : this.kind()));
  /** As the Move tab below: the labels box holds typed text that is in no model. */
  protected readonly spendKept = linkedSignal<{ request: AddRequest; open: boolean }, boolean>({
    source: () => ({ request: this.asked(), open: !this.moveOpen() }),
    computation: ({ request, open }, previous) =>
      open || (previous?.source.request === request && previous.value),
  });
  /** Once opened, the Move tab stays in the page until the next request, so its text is kept. */
  protected readonly moveKept = linkedSignal<{ request: AddRequest; open: boolean }, boolean>({
    source: () => ({ request: this.asked(), open: this.moveOpen() }),
    computation: ({ request, open }, previous) =>
      open || (previous?.source.request === request && previous.value),
  });

  protected readonly tabs = computed(() => {
    const m = this.m();
    const tabs: { value: AddTab; label: string; icon: IconDefinition }[] = [
      { value: 'spend', label: m.spend, icon: faArrowUp },
      { value: 'income', label: m.income, icon: faArrowDown },
    ];
    if (this.#moveAllowed()) tabs.push({ value: 'move', label: m.move, icon: faRightLeft });
    return tabs;
  });

  protected readonly tiles = computed(() => {
    const names = this.#nameTexts();
    const offered = this.kind() === 'income' ? [INCOME] : this.categories().filter(isTileCategory);
    const preferred = [this.asked().category, this.#used().category, DEFAULT_CATEGORY].flatMap(
      (wanted) => offered.filter(({ name }) => name === wanted),
    );
    return [...new Set([...preferred, ...offered])]
      .slice(0, TILE_COUNT)
      .map(({ name, kind, icon }) => ({
        name,
        title: categoryText(name, offered, names),
        icon: categoryIcon(name, kind, icon),
      }));
  });

  protected readonly otherActive = computed(() => {
    const category = this.category();
    const tiles = this.tiles();
    return (
      this.#otherOpened() ||
      tiles.length === 0 ||
      (category !== '' && !tiles.some((tile) => tile.name === category))
    );
  });

  /** One for each saving and currency it holds; the chosen one stays while the savings are not read. */
  protected readonly savingPlaces = computed(() => {
    const { kind, saving: chosen, currency: chosenIn } = this.#model();
    if (kind !== 'spend') return [];
    const places = (this.#savings.hasValue() ? this.#savings.value().items : []).flatMap((line) =>
      line.kind === 'savings' && line.currency !== null
        ? [{ saving: line.category, currency: line.currency }]
        : [],
    );
    const isChosen = (place: { saving: string; currency: string }): boolean =>
      place.saving === chosen && place.currency === chosenIn;
    if (chosen !== '' && !places.some(isChosen))
      places.push({ saving: chosen, currency: chosenIn });
    return places.map((place) => ({
      ...place,
      title: `${savingTitle(place.saving, this.categories(), this.#nameTexts())} ${place.currency}`,
      chosen: isChosen(place),
    }));
  });
  readonly #isPaid = computed(() => {
    const { notPaid, leftOver } = this.#model();
    return !notPaid && !leftOver;
  });
  protected readonly showPlaces = computed(
    () => this.#isPaid() && (this.accounts().length > 0 || this.savingPlaces().length > 0),
  );
  /** Not part of `failed`: a spend can be saved with no place, so the form stays usable. */
  protected readonly savingsFailed = computed(
    () => this.kind() === 'spend' && this.#isPaid() && this.#savings.error() !== undefined,
  );

  protected retrySavings(): void {
    this.#savings.reload();
  }

  protected readonly placesTitle = computed(() => {
    if (this.kind() === 'income') return this.m().incomeAccount;
    return this.savingPlaces().length > 0 ? this.m().spendPlace : this.m().spendAccount;
  });
  protected readonly saveLabel = computed(() =>
    this.kind() === 'spend' ? this.m().saveSpend : this.m().saveIncome,
  );

  /** True once something the user typed would be lost by leaving, on the open tab or behind it. */
  readonly dirty = computed(() => {
    const model = this.#model();
    const category = model.category.trim();
    const amount = model.amount.trim();
    return (
      (amount !== '' && amount !== this.#start()?.amount) ||
      model.note.trim() !== '' ||
      model.labels.length > 0 ||
      (category !== '' && category !== this.#givenCategory()) ||
      (this.labelsField()?.pending() ?? '') !== '' ||
      (this.moveTab()?.dirty() ?? false)
    );
  });
  /** True while a record or a move is being saved. */
  readonly busy = computed(
    () => this.form().submitting() || (this.moveTab()?.submitting() ?? false),
  );

  readonly #tried = signal(false);
  protected readonly dateError = this.#firstError(() => this.form.occurredOn());
  protected readonly amountError = this.#firstError(() => this.form.amount());
  protected readonly noteError = this.#firstError(() => this.form.note());
  protected readonly categoryError = this.#firstError(() => this.form.category());

  protected readonly formError = computed(() => {
    const problem = this.#problem();
    if (!problem) return undefined;
    return problem.code === 'network'
      ? this.m().connectionLost
      : problemMessage(problem, this.#core());
  });

  /** Keyed on the day alone, so typing a category sends no request. */
  readonly #budget = resource({
    params: () => {
      const day = this.#model().occurredOn;
      return isDay(day) ? day : undefined;
    },
    loader: ({ params }) => this.#budgetApi.forDay(params),
  });

  protected readonly budget = computed(() => {
    const { kind, notPaid, occurredOn, category, currency } = this.#model();
    if (kind !== 'spend' || notPaid || !isDay(occurredOn) || !this.#budget.hasValue()) {
      return undefined;
    }
    const hint = budgetHint(this.#budget.value(), this.#storedCategory(category), currency);
    if (hint === undefined) return undefined;
    const m = this.m();
    const exponent = this.#exponent();
    const { plannedMinor, spentMinor, leftMinor } = hint;
    if (plannedMinor === null || leftMinor === null) {
      return {
        text: m.noPlan(formatMoney(spentMinor, exponent, currency)),
        percent: null,
        over: false,
      };
    }
    const over = leftMinor < 0;
    const rest = over
      ? m.overBy(formatAmount(-leftMinor, exponent))
      : m.left(formatAmount(leftMinor, exponent));
    return {
      text: m.budgetLine(
        formatMoney(plannedMinor, exponent, currency),
        formatAmount(spentMinor, exponent),
        rest,
      ),
      percent: spentPercent(plannedMinor, spentMinor),
      over,
    };
  });

  /** Not part of `failed`: the plan is only a hint and must not block the form. */
  protected readonly budgetFailed = computed(() => {
    const { kind, notPaid, occurredOn } = this.#model();
    return kind === 'spend' && !notPaid && isDay(occurredOn) && this.#budget.error() !== undefined;
  });

  protected retryBudget(): void {
    this.#budget.reload();
  }

  private readonly moveTab = viewChild(MoveTab);
  private readonly labelsField = viewChild(LabelsField);
  private readonly amountInput = viewChild<ElementRef<HTMLInputElement>>('amountInput');
  private readonly categoryInput = viewChild<ElementRef<HTMLInputElement>>('categoryInput');

  constructor() {
    effect(() => this.amountInput()?.nativeElement.focus());
  }

  /** An empty field is an error only after Save, so passing through it shows nothing. */
  #firstError(
    field: () => {
      touched(): boolean;
      value(): string;
      errors(): readonly { message?: string }[];
    },
  ) {
    return computed(() => {
      const state = field();
      const shown = state.touched() && (this.#tried() || state.value().trim() !== '');
      return shown ? state.errors()[0]?.message : undefined;
    });
  }

  #blank(kind: AddKind): AddDraft {
    return {
      kind,
      occurredOn: '',
      amount: '',
      refund: false,
      currency: '',
      note: '',
      category: '',
      accountId: '',
      saving: '',
      labels: [],
      counted: true,
      cameBack: false,
      notPaid: false,
      leftOver: false,
    };
  }

  #defaultCategory(kind: AddKind, categories: readonly Category[], requested?: string): string {
    if (requested !== undefined) return this.#fieldText(requested, categories);
    if (kind === 'income') return INCOME_CATEGORY;
    const used = this.#used().category;
    if (used !== undefined && categories.some(({ name }) => name === used))
      return this.#fieldText(used, categories);
    return categories.some(({ name }) => name === DEFAULT_CATEGORY) ? DEFAULT_CATEGORY : '';
  }

  /** A tile holds the stored name; any other category stands in the text field under its page name. */
  #fieldText(name: string, categories: readonly Category[]): string {
    if (name === INCOME_CATEGORY) return name;
    if (categories.some((listed) => listed.name === name && isTileCategory(listed))) return name;
    return categoryText(name, withoutSavings(categories), untracked(this.#nameTexts));
  }

  /** The draft a 401 left behind, read once: it is cleared from storage on read. */
  #restoredDraft(): AddDraft | undefined {
    this.#restored ??= {
      draft: this.#userId === undefined ? undefined : this.#drafts.take(this.#userId),
    };
    return this.#restored.draft;
  }

  protected selectTab(tab: AddTab): void {
    if (tab === 'move') {
      this.moveOpen.set(true);
      return;
    }
    // A field kept while hidden is not created again, so it takes the focus here.
    if (this.moveOpen()) {
      focusAfterRender(this.#host.nativeElement, this.#injector, '#add-amount');
    }
    this.moveOpen.set(false);
    this.#selectKind(tab);
  }

  #selectKind(kind: AddKind): void {
    if (kind === this.kind()) return;
    this.#otherOpened.set(false);
    const category = this.#defaultCategory(kind, this.categories());
    this.#givenCategory.set(category);
    this.#model.update((model) => ({
      ...this.#withoutSaving(model),
      kind,
      category,
      notPaid: false,
      leftOver: false,
    }));
  }

  protected selectCategory(name: string): void {
    this.#otherOpened.set(false);
    this.#model.update((model) => ({ ...model, category: name }));
  }

  protected openOther(): void {
    this.#otherOpened.set(true);
    if (this.tiles().some((tile) => tile.name === this.category())) {
      this.#model.update((model) => ({ ...model, category: '' }));
    }
    afterNextRender(() => this.categoryInput()?.nativeElement.focus(), {
      injector: this.#injector,
    });
  }

  protected selectAccount(id: number): void {
    const accountId = String(id);
    this.#model.update((model) => ({
      ...this.#withoutSaving(model),
      accountId: model.accountId === accountId ? '' : accountId,
    }));
  }

  protected selectSaving({ saving, currency }: { saving: string; currency: string }): void {
    const model = this.#model();
    if (model.saving === saving && model.currency === currency) {
      this.releaseSaving();
      return;
    }
    if (model.saving === '') {
      this.#beforeSaving = { currency: model.currency, accountId: model.accountId };
    }
    this.#model.set({ ...model, saving, currency, accountId: '' });
  }

  /** Takes the saving off, and its currency with it. */
  protected releaseSaving(): void {
    this.#model.update((model) => this.#withoutSaving(model));
  }

  #withoutSaving(model: AddDraft): AddDraft {
    return model.saving === '' ? model : { ...model, ...this.#beforeSaving, saving: '' };
  }

  /** The choice is a saving in one currency, so another currency takes it off. */
  protected dropSaving(): void {
    this.#model.update((model) => ({ ...model, saving: '' }));
  }

  protected setLabels(labels: readonly string[]): void {
    this.#model.update((model) => ({ ...model, labels: [...labels] }));
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    if (this.labelsField()?.takePending() === false) {
      this.moreOpen.set(true);
      focusAfterRender(this.#host.nativeElement, this.#injector, '#add-labels');
      return;
    }
    this.#tried.set(true);
    void submit(this.form, {
      action: async () => {
        this.#problem.set(undefined);
        this.#saveDraft();
        try {
          const newRecord = this.#newRecord();
          const record = await this.#records.create(newRecord);
          this.#clearDraft();
          this.#rememberUsed(newRecord);
          this.#recordsChanged.notify();
          this.saved.emit(record);
        } catch (error) {
          const problem = asApiProblem(error);
          // A 401 sends the user to log in; the draft brings the record back after.
          if (problem.code !== 'unauthenticated') this.#clearDraft();
          this.#problem.set(problem);
          // The server may have saved it before the connection broke, so the pages read again.
          if (problem.code === 'network') this.#recordsChanged.notify();
        }
        return undefined;
      },
      onInvalid: () => {
        if (this.form.occurredOn().invalid() || this.form.note().invalid()) this.moreOpen.set(true);
        focusFirstInvalid(this.#host.nativeElement, this.#injector);
      },
    });
  }

  /** A sheet cell form keeps no draft, and leaves the one of a form it is not. */
  #saveDraft(): void {
    if (this.#userId !== undefined && this.request().cellId === undefined) {
      this.#drafts.save(this.#userId, this.#model());
    }
  }

  #clearDraft(): void {
    if (this.request().cellId === undefined) this.#drafts.clear();
  }

  #rememberUsed(record: NewRecord): void {
    if (this.#userId === undefined) return;
    const category = record.direction === 'spend' ? record.category : undefined;
    this.#lastUsed.write(this.#userId, {
      ...(category ? { category } : {}),
      ...(record.storageId === undefined ? {} : { account: record.storageId }),
    });
  }

  #storedCategory(text: string): string {
    return categoryFromText(text, this.#spendCategories(), this.#nameTexts());
  }

  #direction(model: AddDraft): Direction {
    if (model.kind === 'spend') return model.notPaid ? 'planned' : 'spend';
    return model.leftOver ? 'carry_over' : 'income';
  }

  #newRecord(): NewRecord {
    const model = this.#model();
    const parsed = parseAmount(model.amount, this.#exponent());
    if (!parsed.ok) throw new Error('amount validated before submit');
    const direction = this.#direction(model);
    const category =
      direction === 'carry_over' ? CARRY_OVER_CATEGORY : this.#storedCategory(model.category);
    const note = model.note.trim();
    const { cellId } = this.request();
    return {
      occurredOn: model.occurredOn,
      amountMinor: model.refund ? -parsed.minor : parsed.minor,
      currency: model.currency,
      direction,
      category: category === '' ? null : category,
      labels: model.labels,
      counted: model.counted && !model.cameBack,
      cameBack: model.cameBack,
      ...(note === '' ? {} : { note }),
      ...(this.#isPaid() && model.accountId !== '' ? { storageId: Number(model.accountId) } : {}),
      ...(this.#isPaid() && model.saving !== '' ? { saving: model.saving } : {}),
      ...(cellId === undefined ? {} : { unsettledCellId: cellId }),
    };
  }
}
