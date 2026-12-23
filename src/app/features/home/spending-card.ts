import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { PeriodsApi } from '../../core/api/periods-api';
import { NO_NAME } from '../../core/api/records-query';
import { CategoryName } from '../../core/category-name/category-name';
import { EmptyState } from '../../core/empty-state/empty-state';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { categoryIcon } from '../../core/icon/icons';
import { NO_PICKED_ICONS, type PickedIcons } from '../../core/icon/picked-icons';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { ProgressRow } from '../../core/progress/progress-row';
import { injectReloadOnChange } from '../../core/records-changed';
import { money, percentOf } from './home-sums';
import { HOME_MESSAGES } from './home.messages';

const ROWS = 6;

@Component({
  selector: 'app-spending-card',
  imports: [CategoryName, EmptyState, Icon, ProgressRow, LoadFailed, RouterLink],
  templateUrl: './spending-card.html',
  styleUrl: './home-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SpendingCard {
  readonly start = input.required<string>();
  /** The main currency; with no spending in it, the card shows another one. */
  readonly currency = input<string>();
  readonly exponents = input.required<ReadonlyMap<string, number>>();
  readonly icons = input<PickedIcons>(NO_PICKED_ICONS);

  readonly #api = inject(PeriodsApi);
  protected readonly m = inject(I18n).text(HOME_MESSAGES);

  protected readonly categories = resource({
    params: () => this.start(),
    loader: ({ params }) => this.#api.categories(params),
  });

  protected readonly rows = computed(() => {
    if (!this.categories.hasValue()) return [];
    const categories = this.categories.value();
    const spending = categories
      .flatMap((category) => category.totals)
      .filter((total) => total.spend > 0);
    const main = this.currency();
    const currency = spending.some((total) => total.currency === main)
      ? main
      : spending[0]?.currency;
    if (currency === undefined) return [];
    const spent = categories
      .map((category) => ({
        name: category.name,
        kind: category.kind,
        minor: category.totals.find((total) => total.currency === currency)?.spend ?? 0,
      }))
      .filter((row) => row.minor > 0)
      .sort((a, b) => b.minor - a.minor);
    const whole = spent.reduce((sum, row) => sum + row.minor, 0);
    return spent.slice(0, ROWS).map((row) => ({
      key: row.name ?? NO_NAME,
      name: row.name,
      icon: categoryIcon(row.name, row.kind, this.icons().get(row.name ?? '')),
      amount: money(row.minor, currency, this.exponents()),
      percent: percentOf(row.minor, whole),
    }));
  });

  constructor() {
    injectReloadOnChange(this.categories);
  }
}
