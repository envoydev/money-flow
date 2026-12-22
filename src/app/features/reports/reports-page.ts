import { httpResource } from '@angular/common/http';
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
import { problemText, toApiProblem } from '../../core/api/api-error';
import type { Total, YearTotals } from '../../core/api/api-types';
import { PeriodsApi } from '../../core/api/periods-api';
import { RecordsQuery } from '../../core/api/records-query';
import { injectMoneyNames } from '../../core/api/reference-api';
import { BarChart, type BarGroup, type BarSeries } from '../../core/chart/bar-chart';
import { CORE_MESSAGES } from '../../core/core.messages';
import { localMonth, monthLabel } from '../../core/dates';
import { EmptyState } from '../../core/empty-state/empty-state';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { nextIcon, previousIcon } from '../../core/icon/icons';
import { formatMoney } from '../../core/money';
import { PageHeader } from '../../core/page-header/page-header';
import { categoryText } from '../../core/period/period';
import { injectReloadOnChange } from '../../core/records-changed';
import { REPORTS_MESSAGES } from './reports.messages';

const YEAR_PATTERN = /^\d{4}$/;
const MONTHS_IN_YEAR = 12;
const THOUSAND = 1000;

@Component({
  selector: 'app-reports-page',
  imports: [BarChart, EmptyState, Icon, MatButtonModule, PageHeader, RouterLink],
  templateUrl: './reports-page.html',
  styleUrl: './reports-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReportsPage {
  readonly #query = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly #records = inject(RecordsQuery);
  readonly #periods = inject(PeriodsApi);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(REPORTS_MESSAGES);
  protected readonly exponents = injectMoneyNames().exponents;

  protected readonly year = computed(() => {
    const value = this.#query()?.get('year');
    return value && YEAR_PATTERN.test(value) && Number(value) >= 1
      ? Number(value)
      : Number(localMonth().slice(0, 4));
  });

  protected readonly totals = httpResource<YearTotals>(() => ({
    url: '/api/totals',
    params: { year: String(this.year()).padStart(4, '0') },
  }));
  readonly #names = resource({ loader: () => this.#periods.names() });

  /** Largest money moving first, as on Home; two currencies are never added. */
  protected readonly currencies = computed(() => {
    if (!this.totals.hasValue()) return [];
    const activity = (total: Total): number => total.incomeMinor + total.spendMinor;
    return [...this.totals.value().totals]
      .sort((a, b) => activity(b) - activity(a) || a.currency.localeCompare(b.currency))
      .map((total) => total.currency);
  });
  protected readonly currency = linkedSignal<readonly string[], string | undefined>({
    source: this.currencies,
    computation: (list, previous) =>
      previous?.value !== undefined && list.includes(previous.value) ? previous.value : list[0],
  });

  /** The API cannot say whether a later year has records; years after the current one are not offered. */
  protected readonly hasNextYear = computed(() => this.year() < Number(localMonth().slice(0, 4)));
  protected readonly previousIcon = previousIcon;
  protected readonly nextIcon = nextIcon;
  protected readonly isEmpty = computed(
    () => this.totals.hasValue() && this.currencies().length === 0,
  );
  protected readonly categories = computed(() =>
    (this.#names.hasValue() ? this.#names.value().blocks : []).map((name, _index, all) => ({
      name,
      title: categoryText(name, all, this.#core()),
    })),
  );
  protected readonly category = signal('');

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

  readonly #money = (minor: number): string => {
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
        title: monthLabel(month, core),
        short: core.monthShortNames[index] ?? '',
        income,
        spend,
        incomeText: this.#money(income),
        spendText: this.#money(spend),
        netText: this.#money(income - spend),
      };
    });
  });

  protected readonly yearSums = computed(() => {
    const { income, spend } = this.#sumsOf(
      this.totals.hasValue() ? this.totals.value().totals : [],
    );
    return [
      { title: this.m().totalIn, text: this.#money(income) },
      { title: this.m().totalOut, text: this.#money(spend) },
      { title: this.m().totalLeft, text: this.#money(income - spend) },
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
  /** Axis ticks in whole units, with a k from a thousand. */
  protected readonly axisText = (minor: number): string => {
    const exponent = this.exponents().get(this.currency() ?? '') ?? 0;
    const units = Math.round(minor / 10 ** exponent);
    return units >= THOUSAND ? `${Math.round(units / THOUSAND)}k` : String(units);
  };

  protected readonly labels = computed(() =>
    (this.labelSums.hasValue() ? this.labelSums.value() : [])
      .filter((sums) => sums.currency === this.currency())
      .map((sums) => ({
        name: sums.label ?? this.m().noLabel,
        count: sums.count,
        incomeText: this.#money(sums.incomeMinor),
        spendText: this.#money(sums.spendMinor),
      })),
  );

  protected readonly error = computed(() => {
    const failed = this.totals.error();
    return failed ? problemText(toApiProblem(failed).code, this.#core()) : '';
  });

  constructor() {
    injectReloadOnChange(this.totals, this.labelSums, this.lastYear);
  }

  protected pickCategory(value: string): void {
    this.category.set(value);
  }
}
