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
import { NO_BLOCK } from '../../core/api/records-query';
import { CategoryName } from '../../core/category-name/category-name';
import { EmptyState } from '../../core/empty-state/empty-state';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { categoryIcon } from '../../core/icon/icons';
import { NO_PICKED_ICONS, type PickedIcons } from '../../core/icon/picked-icons';
import { ProgressRow } from '../../core/progress/progress-row';
import { injectReloadOnChange } from '../../core/records-changed';
import { money, percentOf } from './home-sums';
import { HOME_MESSAGES } from './home.messages';

const ROWS = 6;

@Component({
  selector: 'app-spending-card',
  imports: [CategoryName, EmptyState, Icon, ProgressRow, RouterLink],
  templateUrl: './spending-card.html',
  styleUrl: './home-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SpendingCard {
  readonly start = input.required<string>();
  /** The main currency; the card shows nothing in another one. */
  readonly currency = input<string>();
  readonly exponents = input.required<ReadonlyMap<string, number>>();
  readonly icons = input<PickedIcons>(NO_PICKED_ICONS);

  readonly #api = inject(PeriodsApi);
  protected readonly m = inject(I18n).text(HOME_MESSAGES);

  protected readonly blocks = resource({
    params: () => this.start(),
    loader: ({ params }) => this.#api.blocks(params),
  });

  protected readonly rows = computed(() => {
    const currency = this.currency();
    if (!this.blocks.hasValue() || currency === undefined) return [];
    const spent = this.blocks
      .value()
      .map((block) => ({
        name: block.name,
        minor: block.totals.find((total) => total.currency === currency)?.spend ?? 0,
      }))
      .filter((row) => row.minor > 0)
      .sort((a, b) => b.minor - a.minor);
    const whole = spent.reduce((sum, row) => sum + row.minor, 0);
    return spent.slice(0, ROWS).map((row) => ({
      key: row.name ?? NO_BLOCK,
      name: row.name,
      icon: categoryIcon(row.name, this.icons().get(row.name ?? '')),
      amount: money(row.minor, currency, this.exponents()),
      percent: percentOf(row.minor, whole),
    }));
  });

  constructor() {
    injectReloadOnChange(this.blocks);
  }
}
