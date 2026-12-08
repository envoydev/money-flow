import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { sendApi } from './api-error';
import { CellStatus, PeriodCheck, UnsettledCell, UnsettledPage } from './api-types';

const UNSETTLED_URL = '/api/unsettled';

@Injectable({ providedIn: 'root' })
export class WorkbookApi {
  readonly #http = inject(HttpClient);

  check(start: string): Promise<PeriodCheck> {
    return sendApi(this.#http.get<PeriodCheck>(`/api/periods/${start}/check`));
  }

  unsettled(status: CellStatus, cursor?: string): Promise<UnsettledPage> {
    let params = new HttpParams().set('status', status);
    if (cursor !== undefined) params = params.set('cursor', cursor);
    return sendApi(this.#http.get<UnsettledPage>(UNSETTLED_URL, { params }));
  }

  cell(id: number): Promise<UnsettledCell> {
    return sendApi(this.#http.get<UnsettledCell>(`${UNSETTLED_URL}/${id}`));
  }

  dismiss(id: number, dismissed: boolean): Promise<UnsettledCell> {
    return sendApi(this.#http.patch<UnsettledCell>(`${UNSETTLED_URL}/${id}`, { dismissed }));
  }
}
