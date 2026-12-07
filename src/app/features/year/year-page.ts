import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { problemText, toApiProblem } from '../../core/api/api-error';
import type { CurrencyList, Total, YearTotals } from '../../core/api/api-types';
import { localMonth, monthLabel } from '../../core/dates';
import { formatAmount } from '../../core/money';

const YEAR_PATTERN = /^\d{4}$/;
const MONTHS_IN_YEAR = 12;

@Component({
  selector: 'app-year-page',
  imports: [RouterLink, MatButtonModule, MatCardModule],
  templateUrl: './year-page.html',
  styleUrl: './year-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class YearPage {
  readonly #query = toSignal(inject(ActivatedRoute).queryParamMap);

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

  readonly #line = (total: Total, withNet: boolean): string => {
    const exponent = this.#exponents().get(total.currency) ?? 0;
    const text = `${total.currency} Income ${formatAmount(total.incomeMinor, exponent)} Spend ${formatAmount(total.spendMinor, exponent)}`;
    return withNet
      ? `${text} Net ${formatAmount(total.incomeMinor - total.spendMinor, exponent)}`
      : text;
  };

  protected readonly months = computed(() => {
    if (!this.totals.hasValue()) return [];
    const byMonth = new Map(this.totals.value().months.map((m) => [m.month, m.totals]));
    const year = String(this.year()).padStart(4, '0');
    return Array.from({ length: MONTHS_IN_YEAR }, (_, i) => {
      const month = `${year}-${String(i + 1).padStart(2, '0')}`;
      return {
        month,
        title: monthLabel(month),
        lines: (byMonth.get(month) ?? []).map((t) => ({
          currency: t.currency,
          text: this.#line(t, false),
        })),
      };
    });
  });

  protected readonly yearLines = computed(() =>
    this.totals.hasValue()
      ? this.totals.value().totals.map((t) => ({ currency: t.currency, text: this.#line(t, true) }))
      : [],
  );

  protected readonly error = computed(() => {
    const failed = this.totals.error() ?? this.currencies.error();
    return failed ? problemText(toApiProblem(failed).code) : '';
  });

  protected retry(): void {
    if (this.currencies.error()) this.currencies.reload();
    this.totals.reload();
  }
}
