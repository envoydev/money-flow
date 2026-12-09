import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import type { BlockTotal } from '../../core/api/api-types';
import { PeriodsApi } from '../../core/api/periods-api';
import { injectMoneyNames } from '../../core/api/reference-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { categoryIcon } from '../../core/icon/icons';
import { formatAmount } from '../../core/money';
import { blockTitle, sumLines } from '../../core/period/period';
import { PeriodHeader } from '../../core/period/period-header';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { RecordList } from '../../core/record-list/record-list';
import { injectRecordPages, type RecordPages } from '../../core/record-list/record-pages';
import { EXPECTED_MESSAGES } from './expected.messages';

/** The month's bills, the plans and the subscriptions: what the period is expected to cost. */
const EXPECTED_BLOCKS = ['mandatory', 'planned', 'subscriptions'] as const;

@Component({
  selector: 'app-expected-page',
  imports: [Icon, MatButtonModule, PeriodHeader, RecordList, RouterLink],
  templateUrl: './expected-page.html',
  styleUrl: './expected-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExpectedPage {
  readonly #periodsApi = inject(PeriodsApi);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(EXPECTED_MESSAGES);
  protected readonly money = injectMoneyNames();
  protected readonly selection = injectPeriodSelection();

  readonly #pages: Readonly<Record<(typeof EXPECTED_BLOCKS)[number], RecordPages>> = {
    mandatory: this.#pagesOf('mandatory'),
    planned: this.#pagesOf('planned'),
    subscriptions: this.#pagesOf('subscriptions'),
  };
  readonly #blocks = resource({
    params: () => this.selection.start(),
    loader: ({ params }) => this.#periodsApi.blocks(params),
  });

  protected readonly periodName = this.selection.name;

  protected readonly sections = computed(() => {
    const blocks = this.#blocks.hasValue() ? this.#blocks.value() : [];
    return EXPECTED_BLOCKS.map((name) => {
      const totals = blocks.find((block) => block.name === name)?.totals ?? [];
      const title = blockTitle(name, this.#core());
      return {
        name,
        title,
        icon: categoryIcon(name),
        addLabel: this.m().addTo(title),
        empty: this.m().empty(title),
        pages: this.#pages[name],
        sums:
          name === 'planned'
            ? this.#plannedLines(totals)
            : sumLines(totals, this.money.exponents(), this.#core()),
        addQuery: { period: this.selection.start(), block: name },
      };
    });
  });

  #pagesOf(category: string): RecordPages {
    return injectRecordPages(() => {
      const period = this.selection.start();
      return period === undefined ? undefined : { period, category };
    });
  }

  #plannedLines(totals: readonly BlockTotal[]): string[] {
    const format = (minor: number, currency: string): string => {
      const exponent = this.money.exponents().get(currency);
      return `${exponent === undefined ? minor : formatAmount(minor, exponent)} ${currency}`;
    };
    const m = this.m();
    return totals.flatMap((total) => [
      m.notPaid(format(total.planned, total.currency)),
      m.paid(format(total.spend, total.currency)),
    ]);
  }
}
