import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { PeriodsApi } from '../../core/api/periods-api';
import { injectMoneyNames } from '../../core/api/reference-api';
import { WorkbookApi } from '../../core/api/workbook-api';
import { formatAmount } from '../../core/money';
import { blockTitle, periodRange, periodTitle, sumLines } from '../../core/period/period';
import { PeriodHeader } from '../../core/period/period-header';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { NO_BLOCK } from '../../core/api/records-query';

@Component({
  selector: 'app-period-page',
  imports: [MatButtonModule, PeriodHeader, RouterLink],
  templateUrl: './period-page.html',
  styleUrl: './period-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PeriodPage {
  readonly #periodsApi = inject(PeriodsApi);
  readonly #workbookApi = inject(WorkbookApi);
  readonly #money = injectMoneyNames();
  protected readonly selection = injectPeriodSelection();

  readonly #blocks = resource({
    params: () => this.selection.start(),
    loader: ({ params }) => this.#periodsApi.blocks(params),
  });
  readonly #balances = resource({
    params: () => this.selection.start(),
    loader: ({ params }) => this.#periodsApi.balances(params),
  });
  readonly #check = resource({
    params: () => this.selection.start(),
    loader: ({ params }) => this.#workbookApi.check(params),
  });

  protected readonly title = computed(() => {
    const start = this.selection.start();
    return start === undefined ? 'Period' : periodTitle(start);
  });
  protected readonly range = computed(() => {
    const found = this.selection.periods().find((p) => p.start === this.selection.start());
    return found ? periodRange(found.start, found.end) : '';
  });
  protected readonly loaded = computed(() => this.#blocks.hasValue());
  protected readonly failed = computed(
    () => this.selection.list.error() !== undefined || this.#blocks.error() !== undefined,
  );

  protected readonly blocks = computed(() =>
    (this.#blocks.hasValue() ? this.#blocks.value() : []).map((block) => ({
      key: block.name ?? NO_BLOCK,
      link: ['/block', block.name ?? NO_BLOCK],
      title: blockTitle(block.name),
      records: block.records,
      sums: sumLines(block.totals, this.#money.exponents()),
    })),
  );

  protected readonly balances = computed(() =>
    (this.#balances.hasValue() ? this.#balances.value() : []).map((balance, index) => {
      const exponent = this.#money.exponents().get(balance.currency);
      return {
        key: index,
        kind: balance.kind.replace('_', ' '),
        label: balance.label ?? '',
        amount: `${exponent === undefined ? balance.amountMinor : formatAmount(balance.amountMinor, exponent)} ${balance.currency}`,
      };
    }),
  );

  protected readonly check = computed(() => {
    if (!this.#check.hasValue()) return undefined;
    const files = this.#check.value().files;
    if (files.length === 0) return { line: 'No workbook for this period.', movedLate: 0 };
    const sum = (pick: (file: (typeof files)[number]) => number): number =>
      files.reduce((total, file) => total + pick(file), 0);
    const pass = sum((f) => f.totals.pass);
    const fail = sum((f) => f.totals.fail);
    const cells = sum((f) => f.openCells);
    const line =
      fail === 0 && cells === 0
        ? `All ${pass} totals match your workbooks`
        : `${fail} totals differ, ${cells} cells to settle`;
    return { line, movedLate: sum((f) => f.movedLate) };
  });
}
