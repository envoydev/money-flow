import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { BudgetApi, type BudgetLine } from '../../core/api/budget-api';
import { PeriodsApi } from '../../core/api/periods-api';
import { ReferenceApi, exponentsOf } from '../../core/api/reference-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { MONTH_PATTERN, localMonth, localToday, monthLabel, shiftMonth } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { categoryIcon, nextIcon, previousIcon } from '../../core/icon/icons';
import { formatMoney } from '../../core/money';
import { blockTitle, periodRange } from '../../core/period/period';
import { BudgetCard } from './budget-card';
import { PlanForm } from './plan-form';
import { BUDGET_MESSAGES } from './budget.messages';

interface CurrencySum {
  readonly currency: string;
  readonly planned: string;
  readonly spent: string;
  readonly rest: string;
  readonly over: boolean;
}

@Component({
  selector: 'app-budget-page',
  imports: [BudgetCard, Icon, MatButtonModule, PlanForm, RouterLink],
  templateUrl: './budget-page.html',
  styleUrl: './budget-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BudgetPage {
  readonly #budgetApi = inject(BudgetApi);
  readonly #periodsApi = inject(PeriodsApi);
  readonly #referenceApi = inject(ReferenceApi);
  readonly #injector = inject(Injector);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #query = toSignal(inject(ActivatedRoute).queryParamMap);
  private readonly addButton = viewChild<ElementRef<HTMLButtonElement>>('addButton');

  readonly #askedMonth = computed(() => {
    const month = this.#query()?.get('month');
    return month && MONTH_PATTERN.test(month) ? month : undefined;
  });
  readonly #budget = resource({
    params: () => ({ month: this.#askedMonth() }),
    loader: ({ params }) =>
      params.month === undefined
        ? this.#budgetApi.forDay(localToday())
        : this.#budgetApi.forMonth(params.month),
  });
  readonly #currencies = resource({ loader: () => this.#referenceApi.currencies() });
  readonly #names = resource({ loader: () => this.#periodsApi.names() });

  protected readonly m = this.#i18n.text(BUDGET_MESSAGES);
  protected readonly previousIcon = previousIcon;
  protected readonly nextIcon = nextIcon;
  protected readonly adding = signal(false);

  readonly #shown = computed(() => (this.#budget.hasValue() ? this.#budget.value() : undefined));
  protected readonly loaded = computed(() => this.#shown() !== undefined);
  protected readonly loadFailed = computed(() => this.#budget.error() !== undefined);
  protected readonly month = computed(
    () => this.#shown()?.month ?? this.#askedMonth() ?? localMonth(),
  );
  protected readonly monthTitle = computed(() => monthLabel(this.month(), this.#core()));
  protected readonly previousMonth = computed(() => shiftMonth(this.month(), -1));
  protected readonly nextMonth = computed(() => shiftMonth(this.month(), 1));
  protected readonly range = computed(() => {
    const period = this.#shown()?.period;
    return period === undefined ? '' : periodRange(period.start, period.end, this.#core());
  });

  protected readonly exponents = computed(() =>
    exponentsOf(this.#currencies.hasValue() ? this.#currencies.value().items : []),
  );
  protected readonly categoryOptions = computed(() =>
    (this.#names.hasValue() ? this.#names.value().blocks : []).map((name) => ({
      name,
      title: blockTitle(name, this.#core()),
    })),
  );

  protected readonly cards = computed(() =>
    (this.#shown()?.lines ?? []).map((line) => ({
      key: `${line.category ?? ''}\u0000${line.currency}`,
      line,
      title: blockTitle(line.category, this.#core()),
      icon: categoryIcon(line.category),
      exponent: this.exponents().get(line.currency) ?? 0,
    })),
  );

  protected readonly sums = computed(() => {
    const byCurrency = new Map<string, BudgetLine[]>();
    for (const line of this.#shown()?.lines ?? []) {
      byCurrency.set(line.currency, [...(byCurrency.get(line.currency) ?? []), line]);
    }
    return [...byCurrency].map(([currency, lines]): CurrencySum => {
      const exponent = this.exponents().get(currency) ?? 0;
      const planned = lines.reduce((sum, line) => sum + (line.plannedMinor ?? 0), 0);
      const spent = lines.reduce((sum, line) => sum + line.spentMinor, 0);
      const over = spent > planned;
      return {
        currency,
        planned: formatMoney(planned, exponent, currency),
        spent: formatMoney(spent, exponent, currency),
        rest: `${over ? this.m().overBy : this.m().left} ${formatMoney(Math.abs(planned - spent), exponent, currency)}`,
        over,
      };
    });
  });

  protected reload(): void {
    this.#budget.reload();
  }

  protected planAdded(): void {
    this.#budget.reload();
    this.#names.reload();
    this.closeAdd();
  }

  protected closeAdd(): void {
    this.adding.set(false);
    afterNextRender(() => this.addButton()?.nativeElement.focus(), { injector: this.#injector });
  }
}
