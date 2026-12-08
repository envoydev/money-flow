import { Location } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { PeriodsApi } from '../../core/api/periods-api';
import { NO_BLOCK } from '../../core/api/records-query';
import { injectMoneyNames } from '../../core/api/reference-api';
import { blockTitle, sumLines } from '../../core/period/period';
import { PeriodHeader } from '../../core/period/period-header';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { RecordList } from '../../core/record-list/record-list';
import { injectRecordPages } from '../../core/record-list/record-pages';

function noticeOf(state: unknown): string {
  if (typeof state !== 'object' || state === null || !('notice' in state)) return '';
  return typeof state.notice === 'string' ? state.notice : '';
}

@Component({
  selector: 'app-block-page',
  imports: [MatButtonModule, PeriodHeader, RecordList, RouterLink],
  templateUrl: './block-page.html',
  styleUrl: './block-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockPage {
  readonly #periodsApi = inject(PeriodsApi);
  protected readonly money = injectMoneyNames();
  protected readonly selection = injectPeriodSelection();
  /** A line the page that sent the user here left in the history state, such as a delete. */
  protected readonly notice = noticeOf(inject(Location).getState());

  /** The route's block name; '-' is the block-less records. */
  protected readonly name = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('name') ?? NO_BLOCK)),
    { initialValue: NO_BLOCK },
  );
  readonly #blockName = computed(() => (this.name() === NO_BLOCK ? null : this.name()));

  protected readonly pages = injectRecordPages(() => {
    const period = this.selection.start();
    return period === undefined ? undefined : { period, category: this.name() };
  });
  readonly #blocks = resource({
    params: () => this.selection.start(),
    loader: ({ params }) => this.#periodsApi.blocks(params),
  });

  protected readonly title = computed(() => blockTitle(this.#blockName()));
  protected readonly path = computed(() => ['/block', this.name()]);
  protected readonly periodName = this.selection.name;
  readonly #block = computed(() =>
    this.#blocks.hasValue()
      ? this.#blocks.value().find((block) => block.name === this.#blockName())
      : undefined,
  );
  protected readonly count = computed(() => this.#block()?.records ?? 0);
  protected readonly sums = computed(() =>
    sumLines(this.#block()?.totals ?? [], this.money.exponents()),
  );
  protected readonly addQuery = computed(() => {
    const block = this.#blockName();
    return block === null
      ? { period: this.selection.start() }
      : { period: this.selection.start(), block };
  });
}
