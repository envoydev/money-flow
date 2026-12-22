import type pg from 'pg';
import { type CurrencySums, SUM_COLUMNS, SUM_SOURCE } from '../records/sums.ts';

export interface Total {
  readonly currency: string;
  readonly incomeMinor: number;
  readonly spendMinor: number;
}

export interface MonthTotals {
  readonly month: string;
  readonly totals: readonly Total[];
}

export interface YearTotals {
  readonly year: number;
  readonly months: readonly MonthTotals[];
  readonly totals: readonly Total[];
}

interface TotalRow {
  month: string | null;
  is_year: boolean;
  currency: string;
  income_minor: number;
  spend_minor: number;
}

const YEAR_SQL = `
  SELECT to_char(date_trunc('month', period_start), 'YYYY-MM') AS month,
         GROUPING(date_trunc('month', period_start)) = 1 AS is_year,
         currency,
         COALESCE(SUM(amount_minor) FILTER (WHERE counted AND direction = 'income'), 0)::bigint AS income_minor,
         COALESCE(SUM(amount_minor) FILTER (WHERE counted AND direction = 'spend'), 0)::bigint AS spend_minor
    FROM records
   WHERE user_id = $1
     AND period_start >= $2::date
     AND period_start < $3::date
     AND direction IN ('income', 'spend')
   GROUP BY GROUPING SETS ((date_trunc('month', period_start), currency), (currency))
   ORDER BY is_year, month, currency`;

function yearStart(year: number): string {
  return `${String(year).padStart(4, '0')}-01-01`;
}

export async function yearTotals(pool: pg.Pool, userId: number, year: number): Promise<YearTotals> {
  const { rows } = await pool.query<TotalRow>(YEAR_SQL, [
    userId,
    yearStart(year),
    yearStart(year + 1),
  ]);
  const months = new Map<string, Total[]>();
  const totals: Total[] = [];
  for (const row of rows) {
    const total = {
      currency: row.currency,
      incomeMinor: row.income_minor,
      spendMinor: row.spend_minor,
    };
    if (row.is_year || row.month === null) {
      totals.push(total);
      continue;
    }
    const list = months.get(row.month) ?? [];
    list.push(total);
    months.set(row.month, list);
  }
  return {
    year,
    months: [...months].map(([month, monthTotals]) => ({ month, totals: monthTotals })),
    totals,
  };
}

export interface PeriodTotals {
  readonly start: string;
  readonly end: string;
  readonly totals: readonly CurrencySums[];
}

const PERIODS_SQL = `
  WITH starts AS (
    SELECT DISTINCT period_start FROM records
     WHERE user_id = $1 AND period_start <= $2::date
     ORDER BY period_start DESC
     LIMIT $3
  ), mine AS (
    SELECT period_start, period_end, ${SUM_SOURCE} FROM records
     WHERE user_id = $1 AND period_start IN (SELECT s.period_start FROM starts AS s)
  )
  SELECT period_start AS start, max(max(period_end)) OVER (PARTITION BY period_start) AS "end", currency,
         ${SUM_COLUMNS}
    FROM mine
   GROUP BY period_start, currency
   ORDER BY period_start, currency`;

/** The latest periods that have records, up to and with the one that starts at `end`, oldest first. */
export async function periodTotals(
  pool: pg.Pool,
  userId: number,
  end: string,
  count: number,
): Promise<PeriodTotals[]> {
  const { rows } = await pool.query<CurrencySums & { start: string; end: string }>(PERIODS_SQL, [
    userId,
    end,
    count,
  ]);
  const periods = new Map<string, { start: string; end: string; totals: CurrencySums[] }>();
  for (const { start, end: periodEnd, ...sums } of rows) {
    const period = periods.get(start) ?? { start, end: periodEnd, totals: [] };
    period.totals.push(sums);
    periods.set(start, period);
  }
  return [...periods.values()];
}
