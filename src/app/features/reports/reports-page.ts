import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { asApiProblem, problemMessage } from '../../core/api/api-error';
import type { Total } from '../../core/api/api-types';
import { NamesApi } from '../../core/api/names-api';
import { RecordsQuery } from '../../core/api/records-query';
import { injectCurrencies } from '../../core/api/reference-api';
import { TotalsApi } from '../../core/api/totals-api';
import { axisText } from '../../core/chart/axis-text';
import { BarChart, type BarGroup, type BarSeries } from '../../core/chart/bar-chart';
import { CORE_MESSAGES } from '../../core/core.messages';
import { localMonth, monthLabel } from '../../core/dates';
import { EmptyState } from '../../core/empty-state/empty-state';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { nextIcon, previousIcon } from '../../core/icon/icons';
import { anyFailed, reloadFailed } from '../../core/load-failed/failed-reads';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { RefocusHeading } from '../../core/load-failed/refocus-heading';
import { formatMoney } from '../../core/money';
import { PageHeader } from '../../core/page-header/page-header';
import { periodForMonth } from '../../core/period/period';
import { categoryText } from '../../core/category-name/category-text';
import { labelTitle } from '../../core/category-name/label-text';
import { ShownNames } from '../../core/category-name/shown-names';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { injectReloadOnChange } from '../../core/records-changed';
import { REPORTS_MESSAGES } from './reports.messages';

const YEAR_PATTERN = /^\d{4}$/;
const MONTHS_IN_YEAR = 12;

@Component({
  selector: 'app-reports-page',
  imports: [
    BarChart,
    EmptyState,
    Icon,
    LoadFailed,
    MatButtonModule,
    PageHeader,
    RefocusHeading,
    RouterLink,
  ],
  templateUrl: './reports-page.html',
  styleUrl: './reports-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReportsPage {
  readonly #params = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly #records = inject(RecordsQuery);
  readonly #namesApi = inject(NamesApi);
  readonly #totalsApi = inject(TotalsApi);
  protected readonly selection = injectPeriodSelection();
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(REPORTS_MESSAGES);
  readonly #money = injectCurrencies();
  protected readonly exponents = this.#money.exponents;
  protected readonly currencyList = this.#money.currencies;

  protected readonly year = computed(() => {
    const value = this.#params()?.get('year');
    return value && YEAR_PATTERN.test(value) && Number(value) >= 1
      ? Number(value)
      : Number(localMonth().slice(0, 4));
  });

  protected readonly totals = resource({
    params: () => this.year(),
    loader: ({ params }) => this.#totalsApi.year(params),
  });
  readonly #names = resource({ loader: () => this.#namesApi.names() });
  readonly #nameTexts = inject(ShownNames).texts;

  /** Largest money moving first, as on Home; two currencies are never added. */
  protected readonly currencyCodes = computed(() => {
    if (!this.totals.hasValue()) return [];
    const activity = (total: Total): number => total.incomeMinor + total.spendMinor;
    return [...this.totals.value().totals]
      .sort((a, b) => activity(b) - activity(a) || a.currency.localeCompare(b.currency))
      .map((total) => total.currency);
  });
  protected readonly currency = linkedSignal<readonly string[], string | undefined>({
    source: this.currencyCodes,
    computation: (list, previous) =>
      previous?.value !== undefined && list.includes(previous.value) ? previous.value : list[0],
  });

  /** The API cannot say whether a later year has records; years after the current one are not offered. */
  protected readonly hasNextYear = computed(() => this.year() < Number(localMonth().slice(0, 4)));
  protected readonly previousIcon = previousIcon;
  protected readonly nextIcon = nextIcon;
  protected readonly isEmpty = computed(
    () => this.totals.hasValue() && this.currencyCodes().length === 0,
  );
  protected readonly categories = computed(() =>
    (this.#names.hasValue() ? this.#names.value().categories : []).map(({ name }, _index, all) => ({
      name,
      title: categoryText(name, all, this.#nameTexts()),
    })),
  );
  protected readonly category = signal('');
  protected readonly categoriesFailed = computed(() => anyFailed(this.#names));

  /** The newest year that has records, asked for only when this year has none. */
  protected readonly lastYear = resource({
    params: () => (this.isEmpty() ? this.year() : undefined),
    loader: async () => {
      const { items } = await this.#records.listRecords({ limit: 1 });
      const start = items[0]?.periodStart;
      return start === undefined ? undefined : Number(start.slice(0, 4));
    },
  });
  protected readonly labelSums = resource({
    params: () =>
      this.category() === '' ? undefined : { year: this.year(), category: this.category() },
    loader: ({ params }) => this.#records.labelSums(params),
  });

  readonly #format = (minor: number): string => {
    const code = this.currency() ?? '';
    return formatMoney(minor, this.exponents().get(code) ?? 0, code);
  };

  readonly #sumsOf = (totals: readonly Total[]): { income: number; spend: number } => {
    const found = totals.find((total) => total.currency === this.currency());
    return { income: found?.incomeMinor ?? 0, spend: found?.spendMinor ?? 0 };
  };

  protected readonly months = computed(() => {
    if (!this.totals.hasValue()) return [];
    const byMonth = new Map(this.totals.value().months.map((item) => [item.month, item.totals]));
    const year = String(this.year()).padStart(4, '0');
    const core = this.#core();
    return Array.from({ length: MONTHS_IN_YEAR }, (_, index) => {
      const month = `${year}-${String(index + 1).padStart(2, '0')}`;
      const { income, spend } = this.#sumsOf(byMonth.get(month) ?? []);
      return {
        month,
        hasPeriod: periodForMonth(this.selection.periods(), month) !== undefined,
        title: monthLabel(month, core),
        short: core.monthShortNames[index] ?? '',
        income,
        spend,
        incomeText: this.#format(income),
        spendText: this.#format(spend),
        netText: this.#format(income - spend),
      };
    });
  });

  protected readonly yearSums = computed(() => {
    const { income, spend } = this.#sumsOf(
      this.totals.hasValue() ? this.totals.value().totals : [],
    );
    return [
      { title: this.m().totalIn, text: this.#format(income) },
      { title: this.m().totalOut, text: this.#format(spend) },
      { title: this.m().totalLeft, text: this.#format(income - spend) },
    ];
  });

  protected readonly series = computed<readonly BarSeries[]>(() => [
    { name: this.m().chartIn, tone: 'in' },
    { name: this.m().chartOut, tone: 'out' },
  ]);
  protected readonly groups = computed<readonly BarGroup[]>(() =>
    this.months().map((row) => ({
      label: row.short,
      values: [
        { amount: row.income, text: row.incomeText },
        { amount: row.spend, text: row.spendText },
      ],
    })),
  );
  protected readonly axisText = (minor: number): string =>
    axisText(minor, this.exponents().get(this.currency() ?? '') ?? 0);

  protected readonly labels = computed(() =>
    (this.labelSums.hasValue() ? this.labelSums.value() : [])
      .filter((sums) => sums.currency === this.currency())
      .map((sums) => ({
        key: sums.label,
        name: sums.label === null ? this.m().noLabel : labelTitle(sums.label, this.#nameTexts()),
        count: sums.count,
        incomeText: this.#format(sums.incomeMinor),
        spendText: this.#format(sums.spendMinor),
      })),
  );

  protected readonly failed = computed(() => anyFailed(this.totals, this.currencyList));
  /** Says why the totals were refused; a failed currency list has the shared text. */
  protected readonly failedText = computed(() => {
    const error = this.totals.error();
    const core = this.#core();
    return error
      ? `${core.loadFailed} ${problemMessage(asApiProblem(error.cause), core)}`
      : undefined;
  });
  protected readonly periodsFailed = computed(() => anyFailed(this.selection.list));

  constructor() {
    injectReloadOnChange(this.totals, this.#names, this.labelSums, this.lastYear);
  }

  protected pickCategory(value: string): void {
    this.category.set(value);
  }

  protected retry(): void {
    reloadFailed(this.totals, this.currencyList, this.#names, this.lastYear, this.labelSums);
  }

  protected retryCategories(): void {
    reloadFailed(this.#names);
  }
}
