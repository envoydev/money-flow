import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { sendApi } from './api-error';
import { Block, Names, PeriodBalance, PeriodList, Settings, StartDayChange } from './api-types';

@Injectable({ providedIn: 'root' })
export class PeriodsApi {
  readonly #http = inject(HttpClient);

  periods(today: string): Promise<PeriodList> {
    return sendApi(this.#http.get<PeriodList>('/api/periods', { params: { today } }));
  }

  blocks(start: string): Promise<Block[]> {
    return sendApi(this.#http.get<Block[]>(`/api/periods/${start}/blocks`));
  }

  balances(start: string): Promise<PeriodBalance[]> {
    return sendApi(this.#http.get<PeriodBalance[]>(`/api/periods/${start}/balances`));
  }

  names(): Promise<Names> {
    return sendApi(this.#http.get<Names>('/api/names'));
  }

  settings(): Promise<Settings> {
    return sendApi(this.#http.get<Settings>('/api/settings'));
  }

  saveSettings(periodStartDay: number): Promise<StartDayChange> {
    return sendApi(this.#http.put<StartDayChange>('/api/settings', { periodStartDay }));
  }
}
