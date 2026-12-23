import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { RecordsQuery } from '../../core/api/records-query';
import { CORE_MESSAGES } from '../../core/core.messages';
import { CategoryName } from '../../core/category-name/category-name';
import { EmptyState } from '../../core/empty-state/empty-state';
import { flowOf } from '../../core/flow';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { categoryIcon } from '../../core/icon/icons';
import { NO_PICKED_ICONS, type PickedIcons } from '../../core/icon/picked-icons';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { injectReloadOnChange } from '../../core/records-changed';
import { money, shortDay } from './home-sums';
import { HOME_MESSAGES } from './home.messages';

const LIMIT = 5;

@Component({
  selector: 'app-recent-card',
  imports: [CategoryName, EmptyState, Icon, LoadFailed, RouterLink],
  templateUrl: './recent-card.html',
  styleUrl: './home-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecentCard {
  readonly start = input.required<string>();
  readonly exponents = input.required<ReadonlyMap<string, number>>();
  readonly icons = input<PickedIcons>(NO_PICKED_ICONS);

  readonly #query = inject(RecordsQuery);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(HOME_MESSAGES);

  protected readonly page = resource({
    params: () => this.start(),
    loader: ({ params }) =>
      this.#query.listRecords({ period: params, planned: 'no', limit: LIMIT }),
  });

  protected readonly rows = computed(() =>
    (this.page.hasValue() ? this.page.value().items : []).map((record) => {
      const flow = flowOf(record.direction, record.amountMinor);
      return {
        id: record.id,
        title: record.label,
        category: record.category,
        icon: categoryIcon(
          record.category,
          record.categoryKind,
          this.icons().get(record.category ?? ''),
        ),
        day: record.occurredOn === null ? '' : shortDay(record.occurredOn, this.#core()),
        flow,
        flowText: this.#core().flows[flow],
        amount: money(Math.abs(record.amountMinor), record.currency, this.exponents()),
      };
    }),
  );

  constructor() {
    injectReloadOnChange(this.page);
  }
}
