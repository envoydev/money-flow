import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import type { BlockTotal } from '../../core/api/api-types';
import { PeriodsApi } from '../../core/api/periods-api';
import { injectMoneyNames } from '../../core/api/reference-api';
import { formatAmount } from '../../core/money';
import { blockTitle, sumLines } from '../../core/period/period';
import { PeriodHeader } from '../../core/period/period-header';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { RecordList } from '../../core/record-list/record-list';
import { injectRecordPages, type RecordPages } from '../../core/record-list/record-pages';

/** The month's bills, the plans and the subscriptions: what the period is expected to cost. */
const EXPECTED_BLOCKS = ['mandatory', 'planned', 'subscriptions'] as const;

@Component({
  selector: 'app-expected-page',
  imports: [MatButtonModule, PeriodHeader, RecordList, RouterLink],
  templateUrl: './expected-page.html',
  styleUrl: './expected-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExpectedPage {
  readonly #periodsApi = inject(PeriodsApi);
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
      return {
        name,
        title: blockTitle(name),
        pages: this.#pages[name],
        sums:
          name === 'planned'
            ? this.#plannedLines(totals)
            : sumLines(totals, this.money.exponents()),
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
    return totals.flatMap((total) => [
      `Not paid ${format(total.planned, total.currency)}`,
      `Paid ${format(total.spend, total.currency)}`,
    ]);
  }
}
