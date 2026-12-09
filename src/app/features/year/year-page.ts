import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { problemText, toApiProblem } from '../../core/api/api-error';
import type { CurrencyList, Total, YearTotals } from '../../core/api/api-types';
import { localMonth, monthLabel } from '../../core/dates';
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { formatAmount } from '../../core/money';
import { YEAR_MESSAGES } from './year.messages';

interface YearLine {
  readonly currency: string;
  readonly income: string;
  readonly spend: string;
  readonly net: string;
  readonly negative: boolean;
}

const YEAR_PATTERN = /^\d{4}$/;
const MONTHS_IN_YEAR = 12;

@Component({
  selector: 'app-year-page',
  imports: [RouterLink, MatButtonModule],
  templateUrl: './year-page.html',
  styleUrl: './year-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class YearPage {
  readonly #query = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(YEAR_MESSAGES);

  protected readonly year = computed(() => {
    const value = this.#query()?.get('year');
    return value && YEAR_PATTERN.test(value) && Number(value) >= 1
      ? Number(value)
      : Number(localMonth().slice(0, 4));
  });

  protected readonly currencies = httpResource<CurrencyList>(() => '/api/currencies');
  protected readonly totals = httpResource<YearTotals>(() => ({
    url: '/api/totals',
    params: { year: String(this.year()).padStart(4, '0') },
  }));

  readonly #exponents = computed(
    () =>
      new Map(
        (this.currencies.hasValue() ? this.currencies.value().items : []).map((c) => [
          c.code,
          c.exponent,
        ]),
      ),
  );

  readonly #line = (total: Total): YearLine => {
    const exponent = this.#exponents().get(total.currency) ?? 0;
    const net = total.incomeMinor - total.spendMinor;
    return {
      currency: total.currency,
      income: formatAmount(total.incomeMinor, exponent),
      spend: formatAmount(total.spendMinor, exponent),
      net: formatAmount(net, exponent),
      negative: net < 0,
    };
  };

  protected readonly months = computed(() => {
    if (!this.totals.hasValue()) return [];
    const byMonth = new Map(this.totals.value().months.map((m) => [m.month, m.totals]));
    const year = String(this.year()).padStart(4, '0');
    return Array.from({ length: MONTHS_IN_YEAR }, (_, i) => {
      const month = `${year}-${String(i + 1).padStart(2, '0')}`;
      return {
        month,
        title: monthLabel(month, this.#core()),
        lines: (byMonth.get(month) ?? []).map(this.#line),
      };
    });
  });

  protected readonly yearLines = computed(() =>
    this.totals.hasValue() ? this.totals.value().totals.map(this.#line) : [],
  );

  protected readonly error = computed(() => {
    const failed = this.totals.error() ?? this.currencies.error();
    return failed ? problemText(toApiProblem(failed).code, this.#core()) : '';
  });

  protected retry(): void {
    if (this.currencies.error()) this.currencies.reload();
    this.totals.reload();
  }
}
