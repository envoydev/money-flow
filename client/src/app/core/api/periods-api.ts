import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { sendApi } from './api-error';
import { PeriodCategory, PeriodBalance, PeriodList, Settings, StartDayChange } from './api-types';

@Injectable({ providedIn: 'root' })
export class PeriodsApi {
  readonly #http = inject(HttpClient);

  periods(today: string): Promise<PeriodList> {
    return sendApi(this.#http.get<PeriodList>('/api/periods', { params: { today } }));
  }

  categories(start: string): Promise<PeriodCategory[]> {
    return sendApi(this.#http.get<PeriodCategory[]>(`/api/periods/${start}/categories`));
  }

  balances(start: string): Promise<PeriodBalance[]> {
    return sendApi(this.#http.get<PeriodBalance[]>(`/api/periods/${start}/balances`));
  }

  settings(): Promise<Settings> {
    return sendApi(this.#http.get<Settings>('/api/settings'));
  }

  saveSettings(periodStartDay: number): Promise<StartDayChange> {
    return sendApi(this.#http.put<StartDayChange>('/api/settings', { periodStartDay }));
  }
}
