import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { sendApi } from './api-error';
import type { MoneyRecord } from './api-types';

const BILLS_URL = '/api/bills';

export type BillStatus = 'overdue' | 'to_pay' | 'set_aside' | 'paid';

export interface Bill extends MoneyRecord {
  readonly status: BillStatus;
  /** The day the bill was marked as paid in the app; only such a bill can be undone. */
  readonly paidOn: string | null;
}

export interface Payment {
  readonly paidOn: string;
  readonly storageId?: number;
  /** The stored name of the saving that paid; never beside an account. */
  readonly saving?: string;
}

@Injectable({ providedIn: 'root' })
export class BillsApi {
  readonly #http = inject(HttpClient);

  /** The bills of one period; `today` is the person's own day, which decides what is overdue. */
  async listBills(period: string, today: string): Promise<readonly Bill[]> {
    const { items } = await sendApi(
      this.#http.get<{ items: Bill[] }>(BILLS_URL, { params: { period, today } }),
    );
    return items;
  }

  pay(id: number, payment: Payment): Promise<Bill> {
    return sendApi(this.#http.put<Bill>(`${BILLS_URL}/${id}/paid`, payment));
  }

  undoPayment(id: number, today: string): Promise<Bill> {
    return sendApi(this.#http.delete<Bill>(`${BILLS_URL}/${id}/paid`, { params: { today } }));
  }
}
