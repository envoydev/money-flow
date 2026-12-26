import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { BudgetApi } from '../../core/api/budget-api';
import { spentPercent } from '../../core/budget';
import { CategoryName } from '../../core/category-name/category-name';
import { EmptyState } from '../../core/empty-state/empty-state';
import { I18n } from '../../core/i18n/i18n';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { ProgressRow } from '../../core/progress/progress-row';
import { injectReloadOnChange } from '../../core/records-changed';
import { money } from './home-sums';
import { HOME_MESSAGES } from './home.messages';

const ROWS = 4;

@Component({
  selector: 'app-budget-left-card',
  imports: [CategoryName, EmptyState, ProgressRow, LoadFailed, RouterLink],
  templateUrl: './budget-left-card.html',
  styleUrl: './home-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BudgetLeftCard {
  readonly start = input.required<string>();
  readonly currency = input<string>();
  /** False while the summary, which names the currency, is on its way. */
  readonly currencyKnown = input.required<boolean>();
  readonly exponents = input.required<ReadonlyMap<string, number>>();

  readonly #api = inject(BudgetApi);
  protected readonly m = inject(I18n).text(HOME_MESSAGES);

  protected readonly budget = resource({
    params: () => this.start(),
    loader: ({ params }) => this.#api.forDay(params),
  });

  readonly #planned = computed(() =>
    (this.budget.hasValue() ? this.budget.value().lines : []).flatMap((line) =>
      line.plannedMinor !== null && line.plannedMinor > 0
        ? [{ ...line, plannedMinor: line.plannedMinor }]
        : [],
    ),
  );

  /** The plans that are the fullest, an over-budget one first. */
  protected readonly rows = computed(() => {
    const planned = this.#planned();
    const main = this.currency();
    const currency = planned.some((line) => line.currency === main) ? main : planned[0]?.currency;
    if (currency === undefined) return [];
    const exponents = this.exponents();
    const fullness = (spent: number, planned: number): number => spent / planned;
    return planned
      .filter((line) => line.currency === currency)
      .sort(
        (a, b) => fullness(b.spentMinor, b.plannedMinor) - fullness(a.spentMinor, a.plannedMinor),
      )
      .slice(0, ROWS)
      .map((line) => {
        const over = line.spentMinor > line.plannedMinor;
        const percent = spentPercent(line.plannedMinor, line.spentMinor);
        return {
          key: line.category ?? '',
          name: line.category,
          over,
          percent,
          label: this.m().planLabel(percent),
          headline: over
            ? this.m().overBy(money(line.spentMinor - line.plannedMinor, currency, exponents))
            : money(line.spentMinor, currency, exponents),
          detail: this.m().ofPlanned(
            money(line.spentMinor, currency, exponents),
            money(line.plannedMinor, currency, exponents),
          ),
        };
      });
  });

  constructor() {
    injectReloadOnChange(this.budget);
  }
}
