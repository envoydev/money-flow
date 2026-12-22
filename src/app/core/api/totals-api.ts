import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { sendApi } from './api-error';
import type { YearTotals } from './api-types';
import type { Sums } from './records-query';

export interface PeriodTotals {
  readonly start: string;
  readonly end: string;
  readonly totals: readonly Sums[];
}

@Injectable({ providedIn: 'root' })
export class TotalsApi {
  readonly #http = inject(HttpClient);

  year(year: number): Promise<YearTotals> {
    return sendApi(
      this.#http.get<YearTotals>('/api/totals', {
        params: { year: String(year).padStart(4, '0') },
      }),
    );
  }

  /** The latest periods that have records, up to the one that starts at `end`, oldest first. */
  async lastPeriods(end: string, count: number): Promise<readonly PeriodTotals[]> {
    const { items } = await sendApi(
      this.#http.get<{ items: PeriodTotals[] }>('/api/totals/periods', { params: { end, count } }),
    );
    return items;
  }
}
