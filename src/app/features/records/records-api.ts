import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import { toApiProblem } from '../../core/api/api-error';
import { MoneyRecord, NewRecord, RecordPage } from '../../core/api/api-types';

export const RECORDS_URL = '/api/records';
export const PAGE_SIZE = 50;

@Injectable({ providedIn: 'root' })
export class RecordsApi {
  readonly #http = inject(HttpClient);

  list(cursor: string | undefined, month?: string): Promise<RecordPage> {
    let params = new HttpParams().set('limit', PAGE_SIZE);
    if (cursor !== undefined) params = params.set('cursor', cursor);
    if (month !== undefined) params = params.set('month', month);
    return this.#send(this.#http.get<RecordPage>(RECORDS_URL, { params }));
  }

  create(input: NewRecord): Promise<MoneyRecord> {
    const { label, ...rest } = input;
    const trimmed = label?.trim();
    const body: NewRecord = trimmed ? { ...rest, label: trimmed } : rest;
    return this.#send(this.#http.post<MoneyRecord>(RECORDS_URL, body));
  }

  async remove(id: number): Promise<void> {
    await this.#send(this.#http.delete<void>(`${RECORDS_URL}/${id}`));
  }

  async #send<T>(request: Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(request);
    } catch (error) {
      throw toApiProblem(error);
    }
  }
}
