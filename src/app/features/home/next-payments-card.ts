import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { BillsApi, type Bill } from '../../core/api/bills-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { CategoryName } from '../../core/category-name/category-name';
import { EmptyState } from '../../core/empty-state/empty-state';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { categoryIcon } from '../../core/icon/icons';
import { NO_PICKED_ICONS, type PickedIcons } from '../../core/icon/picked-icons';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { LocalDay } from '../../core/local-day';
import { injectReloadOnChange } from '../../core/records-changed';
import { money, shortDay } from './home-sums';
import { HOME_MESSAGES } from './home.messages';

const ROWS = 5;

/** Overdue first, then the earliest day; a bill with no day goes last. */
function byUrgency(a: Bill, b: Bill): number {
  return (
    Number(b.status === 'overdue') - Number(a.status === 'overdue') ||
    (a.occurredOn ?? '9999').localeCompare(b.occurredOn ?? '9999')
  );
}

@Component({
  selector: 'app-next-payments-card',
  imports: [CategoryName, EmptyState, Icon, LoadFailed, RouterLink],
  templateUrl: './next-payments-card.html',
  styleUrl: './home-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NextPaymentsCard {
  readonly start = input.required<string>();
  readonly exponents = input.required<ReadonlyMap<string, number>>();
  readonly icons = input<PickedIcons>(NO_PICKED_ICONS);

  readonly #api = inject(BillsApi);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(HOME_MESSAGES);

  readonly #today = inject(LocalDay).day;
  protected readonly bills = resource({
    params: () => ({ period: this.start(), today: this.#today() }),
    loader: ({ params }) => this.#api.listBills(params.period, params.today),
  });

  protected readonly rows = computed(() =>
    (this.bills.hasValue() ? this.bills.value() : [])
      .filter((bill) => bill.status === 'overdue' || bill.status === 'to_pay')
      .sort(byUrgency)
      .slice(0, ROWS)
      .map((bill) => ({
        id: bill.id,
        title: bill.label,
        category: bill.category,
        icon: categoryIcon(bill.category, bill.categoryKind, this.icons().get(bill.category ?? '')),
        day: bill.occurredOn === null ? '' : shortDay(bill.occurredOn, this.#core()),
        overdue: bill.status === 'overdue',
        amount: money(Math.abs(bill.amountMinor), bill.currency, this.exponents()),
      })),
  );

  constructor() {
    injectReloadOnChange(this.bills);
  }
}
