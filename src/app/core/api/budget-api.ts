import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { sendApi } from './api-error';

const BUDGET_URL = '/api/budget';

export interface BudgetLine {
  readonly category: string | null;
  readonly currency: string;
  readonly plannedMinor: number | null;
  readonly spentMinor: number;
}

export interface Budget {
  readonly month: string;
  readonly period: { readonly start: string; readonly end: string };
  readonly lines: readonly BudgetLine[];
}

export interface PlanInput {
  readonly month: string;
  readonly category: string;
  readonly currency: string;
  readonly amountMinor: number;
}

export interface CopiedPlans {
  readonly copied: number;
  /** The month the plans come from; null when no earlier month has one. */
  readonly from: string | null;
  readonly budget: Budget;
}

@Injectable({ providedIn: 'root' })
export class BudgetApi {
  readonly #http = inject(HttpClient);

  forMonth(month: string): Promise<Budget> {
    return sendApi(this.#http.get<Budget>(BUDGET_URL, { params: { month } }));
  }

  /** The budget of the month whose period holds the day. */
  forDay(day: string): Promise<Budget> {
    return sendApi(this.#http.get<Budget>(BUDGET_URL, { params: { day } }));
  }

  /** An amount of 0 removes the plan. */
  setPlan(input: PlanInput): Promise<BudgetLine> {
    return sendApi(this.#http.put<BudgetLine>(`${BUDGET_URL}/plans`, input));
  }

  /** Fills the month from the latest earlier month with plans; a plan it already has stays. */
  copyPlans(month: string): Promise<CopiedPlans> {
    return sendApi(this.#http.post<CopiedPlans>(`${BUDGET_URL}/plans/copy`, { month }));
  }
}
