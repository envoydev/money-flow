import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { sendApi } from './api-error';
import { RecordPage } from './api-types';

export const RECORDS_URL = '/api/records';
export const PAGE_SIZE = 50;
/** The records filter's word for records with no category. */
export const NO_NAME = '-';

type YesNo = 'yes' | 'no';

export interface SumsFilter {
  readonly period?: string;
  readonly year?: number;
  readonly category?: string;
  readonly label?: string;
  readonly account?: number;
  readonly flow?: 'deposit' | 'withdraw';
  readonly counted?: YesNo;
  readonly cameBack?: YesNo;
  readonly planned?: YesNo;
  /** Looked for in the note and in the labels. */
  readonly text?: string;
  /** The categories whose shown name holds the text; only this side knows the shown names. */
  readonly textCategories?: readonly string[];
}

export interface RecordsFilter extends SumsFilter {
  readonly cursor?: string;
  readonly limit?: number;
}

export interface Sums {
  readonly currency: string;
  readonly incomeMinor: number;
  readonly spendMinor: number;
  readonly savedMinor: number;
  readonly takenMinor: number;
  readonly setAsideMinor: number;
  readonly carriedMinor: number;
  readonly plannedMinor: number;
}

export interface RecordsSummary {
  readonly count: number;
  readonly totals: readonly Sums[];
}

export interface LabelSums extends Sums {
  readonly label: string | null;
  readonly count: number;
}

function sumsParams(filter: SumsFilter): HttpParams {
  const { period, year, category, label, account, flow, counted, cameBack, planned, text } = filter;
  const named = {
    period,
    year,
    category,
    label,
    account,
    flow,
    counted,
    cameBack,
    planned,
    q: text,
  };
  let params = new HttpParams();
  for (const [name, value] of Object.entries(named)) {
    if (value !== undefined) params = params.set(name, value);
  }
  for (const name of filter.textCategories ?? []) params = params.append('qc', name);
  return params;
}

@Injectable({ providedIn: 'root' })
export class RecordsQuery {
  readonly #http = inject(HttpClient);

  listRecords(filter: RecordsFilter): Promise<RecordPage> {
    let params = sumsParams(filter).set('limit', filter.limit ?? PAGE_SIZE);
    if (filter.cursor !== undefined) params = params.set('cursor', filter.cursor);
    return sendApi(this.#http.get<RecordPage>(RECORDS_URL, { params }));
  }

  /** The count and the counted sums of every record the filter keeps, not of one page. */
  summary(filter: SumsFilter): Promise<RecordsSummary> {
    return sendApi(
      this.#http.get<RecordsSummary>(`${RECORDS_URL}/summary`, { params: sumsParams(filter) }),
    );
  }

  /** The same sums by label; a record with two labels is in both lines. */
  async labelSums(filter: SumsFilter): Promise<readonly LabelSums[]> {
    const { items } = await sendApi(
      this.#http.get<{ items: LabelSums[] }>(`${RECORDS_URL}/labels`, {
        params: sumsParams(filter),
      }),
    );
    return items;
  }
}
