import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { PeriodsApi } from '../../core/api/periods-api';
import { injectMoneyNames } from '../../core/api/reference-api';
import { WorkbookApi } from '../../core/api/workbook-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { categoryIcon } from '../../core/icon/icons';
import { formatAmount } from '../../core/money';
import { blockTitle, periodRange, periodTitle, sumCards, sumLines } from '../../core/period/period';
import { PeriodHeader } from '../../core/period/period-header';
import { SumCards } from '../../core/period/sum-cards';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { NO_BLOCK } from '../../core/api/records-query';
import { PERIOD_MESSAGES } from './period.messages';

@Component({
  selector: 'app-period-page',
  imports: [Icon, MatButtonModule, PeriodHeader, SumCards, RouterLink],
  templateUrl: './period-page.html',
  styleUrl: './period-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PeriodPage {
  readonly #periodsApi = inject(PeriodsApi);
  readonly #workbookApi = inject(WorkbookApi);
  readonly #money = injectMoneyNames();
  protected readonly selection = injectPeriodSelection();
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(PERIOD_MESSAGES);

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
    return start === undefined ? this.m().period : periodTitle(start, this.#core());
  });
  protected readonly range = computed(() => {
    const found = this.selection.periods().find((p) => p.start === this.selection.start());
    return found ? periodRange(found.start, found.end, this.#core()) : '';
  });
  protected readonly loaded = computed(() => this.#blocks.hasValue());
  protected readonly failed = computed(
    () => this.selection.list.error() !== undefined || this.#blocks.error() !== undefined,
  );

  protected readonly blocks = computed(() =>
    (this.#blocks.hasValue() ? this.#blocks.value() : []).map((block) => ({
      key: block.name ?? NO_BLOCK,
      link: ['/block', block.name ?? NO_BLOCK],
      title: blockTitle(block.name, this.#core()),
      icon: categoryIcon(block.name),
      records: this.m().records(block.records),
      sums: sumLines(block.totals, this.#money.exponents(), this.#core()),
    })),
  );

  protected readonly summary = computed(() =>
    sumCards(
      (this.#blocks.hasValue() ? this.#blocks.value() : []).flatMap((block) => block.totals),
      this.#money.exponents(),
      this.#core(),
    ),
  );

  protected readonly balances = computed(() =>
    (this.#balances.hasValue() ? this.#balances.value() : []).map((balance, index) => {
      const exponent = this.#money.exponents().get(balance.currency);
      return {
        key: index,
        kind:
          Object.entries(this.m().balanceKinds).find(([kind]) => kind === balance.kind)?.[1] ??
          balance.kind.replaceAll('_', ' '),
        label: balance.label ?? '',
        amount: `${exponent === undefined ? balance.amountMinor : formatAmount(balance.amountMinor, exponent)} ${balance.currency}`,
      };
    }),
  );

  protected readonly check = computed(() => {
    if (!this.#check.hasValue()) return undefined;
    const files = this.#check.value().files;
    const m = this.m();
    if (files.length === 0) return { line: m.noWorkbook, movedLate: '' };
    const sum = (pick: (file: (typeof files)[number]) => number): number =>
      files.reduce((total, file) => total + pick(file), 0);
    const pass = sum((f) => f.totals.pass);
    const fail = sum((f) => f.totals.fail);
    const cells = sum((f) => f.openCells);
    const line = fail === 0 && cells === 0 ? m.allMatch(pass) : m.differ(fail, cells);
    const movedLate = sum((f) => f.movedLate);
    return { line, movedLate: movedLate > 0 ? m.movedLate(movedLate) : '' };
  });
}
