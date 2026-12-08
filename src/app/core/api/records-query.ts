import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { sendApi } from './api-error';
import { RecordPage } from './api-types';

export const RECORDS_URL = '/api/records';
export const PAGE_SIZE = 50;
/** The records filter's word for records with no block. */
export const NO_BLOCK = '-';

export interface RecordsFilter {
  readonly period?: string;
  readonly category?: string;
  readonly cursor?: string;
}

@Injectable({ providedIn: 'root' })
export class RecordsQuery {
  readonly #http = inject(HttpClient);

  listRecords(filter: RecordsFilter): Promise<RecordPage> {
    let params = new HttpParams();
    if (filter.period !== undefined) params = params.set('period', filter.period);
    if (filter.category !== undefined) params = params.set('category', filter.category);
    params = params.set('limit', PAGE_SIZE);
    if (filter.cursor !== undefined) params = params.set('cursor', filter.cursor);
    return sendApi(this.#http.get<RecordPage>(RECORDS_URL, { params }));
  }
}
