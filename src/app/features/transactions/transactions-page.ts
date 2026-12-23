import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Location, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  TemplateRef,
  computed,
  inject,
  linkedSignal,
  resource,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatBottomSheet } from '@angular/material/bottom-sheet';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subject, debounceTime } from 'rxjs';
import { NamesApi } from '../../core/api/names-api';
import { NO_NAME, RecordsQuery, type SumsFilter } from '../../core/api/records-query';
import { injectMoneyNames } from '../../core/api/reference-api';
import { AddOpener, type AddRequest, type PageAddRequest } from '../../core/add-opener';
import { CORE_MESSAGES } from '../../core/core.messages';
import { EmptyState } from '../../core/empty-state/empty-state';
import { focusAfterRenderIfLost } from '../../core/focus';
import { I18n } from '../../core/i18n/i18n';
import { anyFailed, reloadFailed } from '../../core/load-failed/failed-reads';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { RefocusHeading } from '../../core/load-failed/refocus-heading';
import { pickedIcons } from '../../core/icon/picked-icons';
import { Icon } from '../../core/icon/icon';
import { filtersIcon, searchIcon } from '../../core/icon/icons';
import { formatMoney } from '../../core/money';
import { PageHeader } from '../../core/page-header/page-header';
import { MONTH_PATTERN, isDay } from '../../core/dates';
import { categoryTitle, categoryText, ownTitle } from '../../core/category-name/category-text';
import { labelOptions, labelText, labelTitle } from '../../core/category-name/label-text';
import { ShownNames } from '../../core/category-name/shown-names';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { RecordList } from '../../core/record-list/record-list';
import { injectRecordPages } from '../../core/record-list/record-pages';
import { lastValue } from '../../core/last-value';
import { injectReloadOnChange } from '../../core/records-changed';
import { TRANSACTIONS_MESSAGES } from './transactions.messages';

const SEARCH_DELAY_MS = 300;
const TYPES = ['deposit', 'withdraw', 'planned'] as const;
type TypeFilter = (typeof TYPES)[number];
type YesNo = 'yes' | 'no';

/** What the address holds; an empty string is a filter that is off. */
interface Address {
  readonly category: string;
  readonly account: number | undefined;
  readonly label: string;
  readonly type: TypeFilter | undefined;
  readonly counted: YesNo | undefined;
  readonly cameBack: YesNo | undefined;
  readonly text: string;
  readonly period: string | undefined;
  readonly month: string | undefined;
}

function noticeOf(state: unknown): string {
  if (typeof state !== 'object' || state === null || !('notice' in state)) return '';
  return typeof state.notice === 'string' ? state.notice : '';
}

/** Reads the line once: a reload or Back into this history entry must not say it again. */
function takeNotice(location: Location): string {
  const state = location.getState();
  const notice = noticeOf(state);
  if (notice !== '') {
    location.replaceState(location.path(true), '', { ...(state as object), notice: undefined });
  }
  return notice;
}

function yesNo(value: string | null): YesNo | undefined {
  return value === 'yes' || value === 'no' ? value : undefined;
}

function filterOf(
  address: Address,
  period: string | undefined,
  textCategories: readonly string[],
  withLabel: boolean,
): SumsFilter {
  const { type } = address;
  return {
    ...(period === undefined ? {} : { period }),
    ...(address.category === '' ? {} : { category: address.category }),
    ...(withLabel && address.label !== '' ? { label: address.label } : {}),
    ...(address.account === undefined ? {} : { account: address.account }),
    ...(type === 'deposit' || type === 'withdraw' ? { flow: type } : {}),
    ...(type === 'planned' ? { planned: 'yes' as const } : {}),
    ...(address.counted === undefined ? {} : { counted: address.counted }),
    ...(address.cameBack === undefined ? {} : { cameBack: address.cameBack }),
    ...(address.text === '' ? {} : { text: address.text, textCategories }),
  };
}

interface SelectOption {
  readonly value: string;
  readonly title: string;
}

/** The address filters the rows whether or not its list came, so the select still names the value. */
function withChosen(
  options: readonly SelectOption[],
  value: string,
  title: () => string,
): readonly SelectOption[] {
  if (value === '' || options.some((option) => option.value === value)) return options;
  return [...options, { value, title: title() }];
}

/** Add from a filtered list starts with the category the list shows. */
function addRequestFor(category: string): AddRequest {
  if (category === 'income') return { tab: 'income' };
  if (category === '' || category === NO_NAME || category === 'carry_over') return { tab: 'spend' };
  return { tab: 'spend', fromList: category };
}

@Component({
  selector: 'app-transactions-page',
  imports: [
    EmptyState,
    Icon,
    LoadFailed,
    MatButtonModule,
    NgTemplateOutlet,
    PageHeader,
    RecordList,
    RefocusHeading,
    RouterLink,
  ],
  templateUrl: './transactions-page.html',
  styleUrl: './transactions-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransactionsPage {
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #router = inject(Router);
  readonly #route = inject(ActivatedRoute);
  readonly #query = inject(RecordsQuery);
  readonly #sheet = inject(MatBottomSheet);
  readonly #addOpener = inject(AddOpener);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(TRANSACTIONS_MESSAGES);
  protected readonly money = injectMoneyNames();
  protected readonly selection = injectPeriodSelection();
  readonly #arrival = takeNotice(inject(Location));
  /** A line the page that sent the user here left in the history state, such as a delete; another filter takes it off. */
  protected readonly notice = linkedSignal<Address, string>({
    source: () => this.#address(),
    computation: (_address, previous) => (previous === undefined ? this.#arrival : ''),
  });
  protected readonly filtersIcon = filtersIcon;
  protected readonly searchIcon = searchIcon;
  protected readonly sheet = viewChild.required<TemplateRef<unknown>>('sheet');

  readonly #params = toSignal(this.#route.queryParamMap, {
    initialValue: this.#route.snapshot.queryParamMap,
  });
  readonly #address = computed<Address>(() => {
    const params = this.#params();
    const type = params.get('type');
    const account = Number(params.get('account'));
    const period = params.get('period') ?? '';
    const month = params.get('month') ?? '';
    return {
      category: params.get('category') ?? '',
      account: Number.isSafeInteger(account) && account > 0 ? account : undefined,
      label: params.get('label') ?? '',
      type: TYPES.find((known) => known === type),
      counted: yesNo(params.get('counted')),
      cameBack: yesNo(params.get('cameBack')),
      text: params.get('q')?.trim() ?? '',
      period: isDay(period) ? period : undefined,
      month: MONTH_PATTERN.test(month) ? month : undefined,
    };
  });

  readonly #nameTexts = inject(ShownNames).texts;
  readonly #namesApi = inject(NamesApi);
  readonly #names = resource({ loader: () => this.#namesApi.names() });
  readonly #lastNames = lastValue(this.#names);
  /** A boolean, so names read again do not build a new filter. */
  readonly #namesKnown = computed(() => this.#lastNames() !== undefined);
  readonly #textCategories = computed(
    () => {
      const text = this.#address().text.toLowerCase();
      if (text === '') return [];
      return (this.#lastNames()?.categories ?? [])
        .map(({ name }) => name)
        .filter((name) =>
          [categoryTitle(name, this.#nameTexts()), ownTitle(name, this.#nameTexts())].some(
            (title) => title.toLowerCase().includes(text),
          ),
        );
    },
    // Names read again with the same matches must not ask for the list a second time.
    { equal: (a, b) => a.length === b.length && a.every((name, i) => name === b[i]) },
  );

  /** Undefined until the page knows what to ask for; a search names no period of its own. */
  readonly #filter = computed(() => {
    const address = this.#address();
    const searching = address.text !== '';
    const period = searching ? address.period : this.selection.start();
    if (!searching && period === undefined) return undefined;
    if (searching && !this.#namesKnown()) return undefined;
    return filterOf(address, period, this.#textCategories(), true);
  });
  readonly #filterWithoutLabel = computed(() => {
    const address = this.#address();
    const filter = this.#filter();
    if (filter === undefined || address.category === '') return undefined;
    const { label: _label, ...rest } = filter;
    return rest;
  });

  protected readonly pages = injectRecordPages(() => this.#filter());
  readonly #summary = resource({
    params: () => this.#filter(),
    loader: ({ params }) => this.#query.summary(params),
  });
  readonly #labelSums = resource({
    params: () => this.#filterWithoutLabel(),
    loader: ({ params }) => this.#query.labelSums(params),
  });

  protected readonly categories = computed(() => {
    const categories = this.#lastNames()?.categories ?? [];
    return [
      ...categories.map(({ name }) => ({
        value: name,
        title: categoryText(name, categories, this.#nameTexts()),
      })),
      { value: NO_NAME, title: categoryTitle(null, this.#nameTexts()) },
    ];
  });
  protected readonly icons = computed(() => pickedIcons(this.#lastNames()));
  protected readonly labels = computed(() => this.#lastNames()?.labels ?? []);
  protected readonly accounts = computed(() =>
    [...this.money.storageNames()].map(([id, name]) => ({ value: String(id), title: name })),
  );

  /** The box keeps the spaces typed around the text the address holds. */
  protected readonly searchDraft = linkedSignal<string, string>({
    source: () => this.#address().text,
    computation: (text, previous) =>
      previous !== undefined && previous.value.trim() === text ? previous.value : text,
  });
  readonly #periodUnknown = computed(
    () => this.selection.start() === undefined && anyFailed(this.selection.list),
  );
  /** The page asks for nothing until it knows the period, so a failed period read stops it. */
  protected readonly periodFailed = computed(
    () => this.#address().text === '' && this.#periodUnknown(),
  );
  protected readonly listFailed = computed(
    () =>
      this.pages.failed() ||
      anyFailed(this.money.currencies) ||
      (this.#address().text !== '' && !this.#namesKnown() && anyFailed(this.#names)),
  );
  protected readonly failed = computed(() => this.periodFailed() || this.listFailed());
  protected readonly loaded = computed(
    () => this.pages.loaded() && this.money.currencies.hasValue(),
  );
  protected readonly filtersFailed = computed(() => anyFailed(this.#names, this.money.storages));
  protected readonly sumsFailed = computed(() => anyFailed(this.#summary, this.#labelSums));
  protected readonly summaryFailed = computed(() => anyFailed(this.#summary));
  /** A search in all dates runs without the period list, so its failure leaves the rows. */
  protected readonly periodsFailed = computed(
    () => this.#address().text !== '' && this.#periodUnknown(),
  );
  protected readonly isFiltered = computed(() => {
    const a = this.#address();
    return (
      a.category !== '' ||
      a.account !== undefined ||
      a.label !== '' ||
      a.type !== undefined ||
      a.counted !== undefined ||
      a.cameBack !== undefined ||
      a.text !== ''
    );
  });
  protected readonly allDates = computed(
    () => this.#address().text !== '' && this.#address().period === undefined,
  );
  protected readonly category = computed(() => this.#address().category);
  protected readonly addRequest = computed<PageAddRequest>(() => {
    const { category, account } = this.#address();
    return {
      ...addRequestFor(category),
      ...(account === undefined ? {} : { account }),
      // A search in all dates shows no period, so the form starts on today.
      ...(this.allDates() ? { period: undefined } : {}),
    };
  });
  protected readonly values = computed(() => {
    const a = this.#address();
    return {
      category: a.category,
      account: a.account === undefined ? '' : String(a.account),
      label: a.label,
      type: a.type ?? '',
      counted: a.counted ?? '',
      cameBack: a.cameBack ?? '',
    };
  });

  protected readonly selects = computed(() => {
    const m = this.m();
    const value = this.values();
    const all = { value: '', title: m.all };
    const categories = this.#lastNames()?.categories ?? [];
    const labels = labelOptions(this.labels(), this.#nameTexts());
    return [
      {
        name: 'category',
        title: m.category,
        value: value.category,
        options: [
          all,
          ...withChosen(this.categories(), value.category, () =>
            categoryText(
              value.category,
              [...categories, { name: value.category, kind: 'custom', icon: null, nameUk: null }],
              this.#nameTexts(),
            ),
          ),
        ],
      },
      {
        name: 'account',
        title: m.account,
        value: value.account,
        options: [
          all,
          ...withChosen(this.accounts(), value.account, () => m.accountNumber(value.account)),
        ],
      },
      {
        name: 'label',
        title: m.label,
        value: value.label,
        options: [
          all,
          ...withChosen(labels, value.label, () => labelTitle(value.label, this.#nameTexts())),
        ],
      },
      {
        name: 'type',
        title: m.type,
        value: value.type,
        options: [
          all,
          { value: 'deposit', title: m.deposit },
          { value: 'withdraw', title: m.withdraw },
          { value: 'planned', title: m.toPay },
        ],
      },
      {
        name: 'counted',
        title: m.inTotals,
        value: value.counted,
        options: [all, { value: 'yes', title: m.yes }, { value: 'no', title: m.no }],
      },
      {
        name: 'cameBack',
        title: m.cameBack,
        value: value.cameBack,
        options: [all, { value: 'yes', title: m.yes }, { value: 'no', title: m.no }],
      },
    ];
  });

  protected readonly count = computed(() =>
    this.#summary.hasValue() ? this.m().count(this.#summary.value().count) : '',
  );
  protected readonly stats = computed(() => {
    if (!this.#summary.hasValue() || !this.money.currencies.hasValue()) return [];
    const m = this.m();
    const exponents = this.money.exponents();
    const money = (minor: number, currency: string): string =>
      formatMoney(minor, exponents.get(currency) ?? 0, currency);
    return this.#summary.value().totals.flatMap((sums) =>
      [
        { key: 'in', name: m.moneyIn, minor: sums.incomeMinor },
        { key: 'out', name: m.moneyOut, minor: sums.spendMinor },
        { key: 'saved', name: m.intoSavings, minor: sums.savedMinor },
        { key: 'taken', name: m.fromSavings, minor: sums.takenMinor },
      ]
        .filter((line) => line.minor !== 0)
        .map((line) => ({
          key: `${line.key} ${sums.currency}`,
          name: line.name,
          amount: money(line.minor, sums.currency),
        })),
    );
  });
  protected readonly labelRows = computed(() => {
    if (!this.#labelSums.hasValue() || !this.money.currencies.hasValue()) return [];
    const m = this.m();
    const exponents = this.money.exponents();
    return this.#labelSums.value().map((row) => {
      const money = (minor: number): string =>
        formatMoney(minor, exponents.get(row.currency) ?? 0, row.currency);
      const parts = [
        ...(row.spendMinor === 0 ? [] : [`${m.moneyOut} ${money(row.spendMinor)}`]),
        ...(row.incomeMinor === 0 ? [] : [`${m.moneyIn} ${money(row.incomeMinor)}`]),
      ];
      return {
        key: `${row.label ?? ''} ${row.currency}`,
        label: row.label,
        name:
          row.label === null ? m.noLabel : labelText(row.label, this.labels(), this.#nameTexts()),
        count: row.count,
        amounts: parts.join(' · '),
        active: row.label !== null && row.label === this.#address().label,
      };
    });
  });

  readonly #typed = new Subject<string>();

  constructor() {
    injectReloadOnChange(this.pages, this.#summary, this.#labelSums, this.#names);
    if (this.#arrival !== '') void inject(LiveAnnouncer).announce(this.#arrival, 'polite');
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => this.#sheet.dismiss());
    this.#typed
      .pipe(debounceTime(SEARCH_DELAY_MS), takeUntilDestroyed(destroyRef))
      .subscribe((text) => this.#search(text));
  }

  protected retry(): void {
    reloadFailed(
      this.selection.list,
      this.money.currencies,
      this.money.storages,
      this.#names,
      this.#summary,
      this.#labelSums,
    );
    if (this.pages.failed()) this.pages.reload();
  }

  protected retryFilters(): void {
    reloadFailed(this.#names, this.money.storages);
  }

  protected retrySums(): void {
    reloadFailed(this.#summary, this.#labelSums);
  }

  protected typeSearch(text: string): void {
    this.searchDraft.set(text);
    this.#typed.next(text);
  }

  protected choose(name: string, value: string): void {
    void this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams: { [name]: value === '' ? null : value },
      queryParamsHandling: 'merge',
    });
  }

  protected clear(): void {
    const { period, month } = this.#address();
    // Takes the place of a search that still waits for the typing to end.
    this.typeSearch('');
    void this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams: {
        ...(period === undefined ? {} : { period }),
        ...(month === undefined ? {} : { month }),
      },
    });
  }

  protected async showMore(): Promise<void> {
    const shown = this.pages.records().length;
    await this.pages.showMore();
    focusAfterRenderIfLost(
      this.#host.nativeElement,
      this.#injector,
      `app-record-list tbody tr:nth-child(${shown + 1}) a`,
      'app-record-list tbody tr:last-child a',
    );
  }

  protected openFilters(): void {
    this.#sheet.open(this.sheet());
  }

  protected closeFilters(): void {
    this.#sheet.dismiss();
  }

  protected add(): void {
    this.#addOpener.openFromPage();
  }

  /** A new search looks in every date; the period switch narrows it again. */
  #search(text: string): void {
    const next = text.trim();
    if (next === this.#address().text) return;
    const startsSearch = this.#address().text === '' && next !== '';
    void this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams: { q: next === '' ? null : next, ...(startsSearch ? { period: null } : {}) },
      queryParamsHandling: 'merge',
      replaceUrl: !startsSearch,
    });
  }
}
