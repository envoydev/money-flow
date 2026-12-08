import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { sendApi } from '../../core/api/api-error';
import { Classification, MoneyRecord, NewRecord } from '../../core/api/api-types';
import { RECORDS_URL } from '../../core/api/records-query';

@Injectable({ providedIn: 'root' })
export class RecordsApi {
  readonly #http = inject(HttpClient);

  get(id: number): Promise<MoneyRecord> {
    return sendApi(this.#http.get<MoneyRecord>(`${RECORDS_URL}/${id}`));
  }

  create(input: NewRecord): Promise<MoneyRecord> {
    const { label, ...rest } = input;
    const trimmed = label?.trim();
    const body: NewRecord = trimmed ? { ...rest, label: trimmed } : rest;
    return sendApi(this.#http.post<MoneyRecord>(RECORDS_URL, body));
  }

  patch(id: number, classification: Classification): Promise<MoneyRecord> {
    return sendApi(this.#http.patch<MoneyRecord>(`${RECORDS_URL}/${id}`, classification));
  }

  async remove(id: number): Promise<void> {
    await sendApi(this.#http.delete<void>(`${RECORDS_URL}/${id}`));
  }
}
