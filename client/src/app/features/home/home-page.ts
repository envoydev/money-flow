import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { AddOpener, type AddTab } from '../../core/add-opener';
import { RecordsQuery } from '../../core/api/records-query';
import { NamesApi } from '../../core/api/names-api';
import { pickedIcons } from '../../core/icon/picked-icons';
import { injectCurrencies } from '../../core/api/reference-api';
import { TotalsApi } from '../../core/api/totals-api';
import { axisText } from '../../core/chart/axis-text';
import { BarChart, type BarGroup, type BarSeries } from '../../core/chart/bar-chart';
import { CORE_MESSAGES } from '../../core/core.messages';
import { EmptyState } from '../../core/empty-state/empty-state';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { plusIcon } from '../../core/icon/icons';
import { anyFailed, reloadFailed } from '../../core/load-failed/failed-reads';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { PageHeader } from '../../core/page-header/page-header';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { injectReloadOnChange } from '../../core/records-changed';
import { AccountsCard } from './accounts-card';
import { BudgetLeftCard } from './budget-left-card';
import { figuresByCurrency, figuresOf, money, shortDay, type Figures } from './home-sums';
import { HOME_MESSAGES } from './home.messages';
import { NextPaymentsCard } from './next-payments-card';
import { RecentCard } from './recent-card';
import { SpendingCard } from './spending-card';

const CHART_PERIODS = 6;
const DAY_MS = 86_400_000;

interface QuickAction {
  readonly tab: AddTab;
  readonly text: string;
}

interface StatLine {
  readonly currency: string;
  readonly text: string;
  /** What went the other way, such as money taken back out of savings. */
  readonly back: string;
  readonly last: string;
}

@Component({
  selector: 'app-home-page',
  imports: [
    AccountsCard,
    BarChart,
    BudgetLeftCard,
    EmptyState,
    Icon,
    MatButtonModule,
    NextPaymentsCard,
    PageHeader,
    RecentCard,
    LoadFailed,
    SpendingCard,
  ],
  templateUrl: './home-page.html',
  styleUrl: './home-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomePage {
  readonly #opener = inject(AddOpener);
  readonly #query = inject(RecordsQuery);
  readonly #totals = inject(TotalsApi);
  readonly #namesApi = inject(NamesApi);
  readonly #money = injectCurrencies();
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly selection = injectPeriodSelection();
  protected readonly m = this.#i18n.text(HOME_MESSAGES);
  protected readonly plusIcon = plusIcon;
  protected readonly exponents = this.#money.exponents;
  protected readonly currencies = this.#money.currencies;

  readonly #names = resource({ loader: () => this.#namesApi.names() });
  protected readonly icons = computed(() =>
    pickedIcons(this.#names.hasValue() ? this.#names.value() : undefined),
  );
  protected readonly summary = resource({
    params: () => this.selection.start(),
    loader: ({ params }) => this.#query.summary({ period: params }),
  });
  protected readonly history = resource({
    params: () => this.selection.start(),
    loader: ({ params }) => this.#totals.lastPeriods(params, CHART_PERIODS),
  });

  /** Without the currencies an amount is wrong, without a period there is nothing to ask for. */
  protected readonly failed = computed(
    () =>
      anyFailed(this.currencies) ||
      (this.selection.start() === undefined && anyFailed(this.selection.list)),
  );

  protected readonly figures = computed(() =>
    this.summary.hasValue() ? figuresByCurrency(this.summary.value().totals) : [],
  );
  protected readonly isEmpty = computed(
    () => this.summary.hasValue() && this.summary.value().count === 0,
  );
  /** The currency with the most money moving: the cash flow chart draws only it, the spending and budget cards prefer it. */
  protected readonly mainCurrency = computed(() => this.figures()[0]?.currency);

  protected readonly quickActions = computed<readonly QuickAction[]>(() => {
    const { spend, income, transfer } = this.#core().directions;
    return [
      { tab: 'spend', text: spend },
      { tab: 'income', text: income },
      { tab: 'move', text: transfer },
    ];
  });

  readonly #lastPeriod = computed(() => {
    if (!this.history.hasValue()) return undefined;
    const items = this.history.value();
    const at = items.findIndex((item) => item.start === this.selection.start());
    const shown = items[at];
    const before = items[at - 1];
    // The history skips periods with no record, so the one before in it can be older.
    return shown && before && Date.parse(before.end) + DAY_MS === Date.parse(shown.start)
      ? before
      : undefined;
  });

  /** Each currency's figure, its text and what it was last period. */
  protected readonly stats = computed(() => {
    const exponents = this.exponents();
    const previous = this.#lastPeriod()?.totals.map(figuresOf) ?? [];
    const m = this.m();
    const pick = (
      title: string,
      read: (figures: Figures) => number,
      readBack: (figures: Figures) => number = () => 0,
    ): { title: string; lines: StatLine[] } => ({
      title,
      lines: this.figures().flatMap((figures, index) => {
        const before = previous.find((item) => item.currency === figures.currency);
        const back = readBack(figures);
        const isEmpty = read(figures) === 0 && back === 0 && (!before || read(before) === 0);
        // The main currency always shows; another one only when it has something to say.
        if (index > 0 && isEmpty) return [];
        return [
          {
            currency: figures.currency,
            text: money(read(figures), figures.currency, exponents),
            back: back === 0 ? '' : m.takenOut(money(back, figures.currency, exponents)),
            last: before ? m.lastPeriod(money(read(before), figures.currency, exponents)) : '',
          },
        ];
      }),
    });
    return [
      pick(m.moneyIn, (figures) => figures.incomeMinor),
      pick(m.moneyOut, (figures) => figures.spendMinor),
      pick(
        m.savings,
        (figures) => figures.savedMinor,
        (figures) => figures.takenMinor,
      ),
    ];
  });

  protected readonly leftLines = computed(() => {
    const exponents = this.exponents();
    return this.figures().map((figures) => ({
      currency: figures.currency,
      left: money(figures.leftMinor, figures.currency, exponents),
      afterBills: money(figures.afterBillsMinor, figures.currency, exponents),
    }));
  });

  protected readonly series = computed<readonly BarSeries[]>(() => [
    { name: this.m().chartIn, tone: 'in' },
    { name: this.m().chartOut, tone: 'out' },
  ]);
  protected readonly groups = computed<readonly BarGroup[]>(() => {
    const currency = this.mainCurrency();
    if (currency === undefined || !this.history.hasValue()) return [];
    const exponents = this.exponents();
    return this.history.value().map((item) => {
      const sums = item.totals.find((total) => total.currency === currency);
      const income = sums?.incomeMinor ?? 0;
      const spend = sums?.spendMinor ?? 0;
      return {
        label: shortDay(item.start, this.#core()),
        values: [
          { amount: income, text: money(income, currency, exponents) },
          { amount: spend, text: money(spend, currency, exponents) },
        ],
      };
    });
  });
  protected readonly chartNote = computed(() => {
    const currency = this.mainCurrency();
    return currency === undefined ? '' : this.m().chartNote(currency, CHART_PERIODS);
  });
  protected readonly axisText = (minor: number): string =>
    axisText(minor, this.exponents().get(this.mainCurrency() ?? '') ?? 0);

  constructor() {
    injectReloadOnChange(this.summary, this.history);
  }

  protected retry(): void {
    reloadFailed(this.selection.list, this.currencies, this.#names, this.summary, this.history);
  }

  protected open(tab: AddTab): void {
    const period = this.selection.elsewhere();
    this.#opener.open({ tab, ...(period === undefined ? {} : { period }) });
  }
}
