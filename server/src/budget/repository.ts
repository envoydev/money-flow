import type pg from 'pg';
import { inTransaction } from '../db/transaction.ts';
import { AppError } from '../http/errors.ts';
import { ensureCategories, findCategory, foldName } from '../names/names.ts';
import { type CategoryKind, compareCategories } from '../periods/category-kinds.ts';

type Db = pg.Pool | pg.PoolClient;

export interface PeriodRange {
  readonly start: string;
  readonly end: string;
}

export interface BudgetLine {
  readonly category: string | null;
  readonly categoryKind: CategoryKind | null;
  readonly currency: string;
  readonly plannedMinor: number | null;
  readonly spentMinor: number;
}

export interface Budget {
  readonly month: string;
  readonly period: PeriodRange;
  readonly lines: readonly BudgetLine[];
}

export interface PlanChange {
  readonly month: string;
  readonly category: string;
  readonly currency: string;
  readonly amountMinor: number;
}

export interface PlanResult {
  readonly line: BudgetLine;
  /** The plan row written or removed; null when a removal found no plan. */
  readonly planId: number | null;
}

function firstDay(month: string): string {
  return `${month}-01`;
}

/**
 * The period that starts in a month: an imported one when the sheets have it, else the one that
 * period_for gives the start day, or the day after a sheet period that still covers the start day.
 */
async function monthPeriod(db: Db, userId: number, month: string): Promise<PeriodRange> {
  const { rows } = await db.query<PeriodRange>(
    `WITH sheet AS (
       SELECT period_start AS s, max(period_end) AS e
         FROM (SELECT period_start, period_end FROM records
                WHERE user_id = $1 AND source_cell_id IS NOT NULL
                  AND period_start >= $2::date AND period_start < ($2::date + INTERVAL '1 month')
               UNION ALL
               SELECT period_start, period_end FROM balances
                WHERE user_id = $1
                  AND period_start >= $2::date AND period_start < ($2::date + INTERVAL '1 month')) AS seen
        GROUP BY period_start
        ORDER BY period_start
        LIMIT 1
     ),
     computed AS (
       SELECT make_date(extract(YEAR FROM $2::date)::INT, extract(MONTH FROM $2::date)::INT,
                        u.period_start_day) AS s
         FROM users AS u
        WHERE u.id = $1
     ),
     free AS (
       SELECT coalesce((SELECT max(r.period_end) + 1 FROM records AS r
                         WHERE r.user_id = $1 AND r.source_cell_id IS NOT NULL
                           AND r.period_start < c.s AND r.period_end >= c.s), c.s) AS day
         FROM computed AS c
     )
     SELECT s AS start, e AS end FROM sheet
     UNION ALL
     SELECT p.period_start, p.period_end FROM free, period_for($1, free.day) AS p
      WHERE NOT EXISTS (SELECT 1 FROM sheet)`,
    [userId, firstDay(month)],
  );
  const period = rows[0];
  if (!period) throw new Error('no period for a month of a known user');
  return period;
}

async function dayPeriod(db: Db, userId: number, day: string): Promise<PeriodRange> {
  const { rows } = await db.query<PeriodRange>(
    'SELECT period_start AS start, period_end AS end FROM period_for($1, $2::date)',
    [userId, day],
  );
  const period = rows[0];
  if (!period) throw new Error('period_for returned no period');
  return period;
}

interface LineRow {
  category: string | null;
  kind: CategoryKind | null;
  currency: string;
  planned: number | null;
  spent: number;
}

/** One line per category and currency with a plan in the month or a spend in its period. */
async function budgetLines(
  db: Db,
  userId: number,
  month: string,
  period: PeriodRange,
  only?: { categoryId: number; currency: string },
): Promise<BudgetLine[]> {
  const { rows } = await db.query<LineRow>(
    `WITH spent AS (
       SELECT r.category_id, r.currency, sum(r.amount_minor)::BIGINT AS spent
         FROM records AS r
        WHERE r.user_id = $1 AND r.period_start = $2::date AND r.direction = 'spend' AND r.counted
        GROUP BY r.category_id, r.currency
     ),
     plans AS (
       SELECT p.category_id, p.currency, p.amount_minor
         FROM category_plans AS p
        WHERE p.user_id = $1 AND p.period_month = $3::date
     )
     SELECT c.name AS category, c.kind, coalesce(p.currency, s.currency) AS currency,
            p.amount_minor AS planned, coalesce(s.spent, 0)::BIGINT AS spent
       FROM plans AS p
       FULL JOIN spent AS s ON s.category_id = p.category_id AND s.currency = p.currency
       LEFT JOIN categories AS c ON c.user_id = $1 AND c.id = coalesce(p.category_id, s.category_id)
      WHERE $4::bigint IS NULL
         OR (coalesce(p.category_id, s.category_id) = $4::bigint
             AND coalesce(p.currency, s.currency) = $5::text)`,
    [userId, period.start, firstDay(month), only?.categoryId ?? null, only?.currency ?? null],
  );
  return rows
    .toSorted(
      (a, b) =>
        compareCategories(
          { name: a.category, kind: a.kind ?? 'none' },
          { name: b.category, kind: b.kind ?? 'none' },
        ) || a.currency.localeCompare(b.currency),
    )
    .map((row) => ({
      category: row.category,
      categoryKind: row.kind,
      currency: row.currency,
      plannedMinor: row.planned,
      spentMinor: row.spent,
    }));
}

export async function budgetForMonth(
  pool: pg.Pool,
  userId: number,
  month: string,
): Promise<Budget> {
  const period = await monthPeriod(pool, userId, month);
  return { month, period, lines: await budgetLines(pool, userId, month, period) };
}

export async function budgetForDay(pool: pg.Pool, userId: number, day: string): Promise<Budget> {
  const period = await dayPeriod(pool, userId, day);
  const month = period.start.slice(0, 7);
  return { month, period, lines: await budgetLines(pool, userId, month, period) };
}

/** A line with no plan and no spend, also for a category that is not stored. */
async function emptyLine(
  client: pg.PoolClient,
  category: string,
  currency: string,
): Promise<BudgetLine> {
  const { rows } = await client.query<{ kind: CategoryKind }>('SELECT category_kind($1) AS kind', [
    category,
  ]);
  return {
    category,
    categoryKind: rows[0]?.kind ?? null,
    currency,
    plannedMinor: null,
    spentMinor: 0,
  };
}

/** An amount of 0 removes the plan; any other amount sets it. */
export function setPlan(pool: pg.Pool, userId: number, change: PlanChange): Promise<PlanResult> {
  return inTransaction(pool, async (client) => {
    const currency = await client.query('SELECT 1 FROM currencies WHERE code = $1', [
      change.currency,
    ]);
    if (currency.rowCount === 0) {
      throw new AppError(400, 'validation_failed', 'Unknown currency.', 'currency_unknown');
    }
    const removes = change.amountMinor === 0;
    const categoryId = removes
      ? await findCategory(client, userId, change.category)
      : (await ensureCategories(client, userId, [change.category])).get(foldName(change.category));
    if (categoryId === undefined) {
      if (!removes) throw new Error('a category just ensured is missing');
      return { line: await emptyLine(client, change.category, change.currency), planId: null };
    }
    const written = removes
      ? await client.query<{ id: number }>(
          `DELETE FROM category_plans
              WHERE user_id = $1 AND period_month = $2::date AND category_id = $3 AND currency = $4
              RETURNING id`,
          [userId, firstDay(change.month), categoryId, change.currency],
        )
      : await client.query<{ id: number }>(
          `INSERT INTO category_plans (user_id, category_id, period_month, currency, amount_minor)
             VALUES ($1, $3, $2::date, $4, $5)
             ON CONFLICT (user_id, period_month, category_id, currency)
             DO UPDATE SET amount_minor = EXCLUDED.amount_minor, updated_at = now()
             RETURNING id`,
          [userId, firstDay(change.month), categoryId, change.currency, change.amountMinor],
        );
    const period = await monthPeriod(client, userId, change.month);
    const [line] = await budgetLines(client, userId, change.month, period, {
      categoryId,
      currency: change.currency,
    });
    const name = await client.query<{ name: string }>(
      'SELECT name FROM categories WHERE user_id = $1 AND id = $2',
      [userId, categoryId],
    );
    return {
      line:
        line ?? (await emptyLine(client, name.rows[0]?.name ?? change.category, change.currency)),
      planId: written.rows[0]?.id ?? null,
    };
  });
}

export interface CopiedPlans {
  readonly copied: number;
  /** The month the plans come from; null when no earlier month has one. */
  readonly from: string | null;
  readonly budget: Budget;
}

/** Copies the plans of the latest earlier month that has any; a plan the month already has stays. */
export function copyPlans(pool: pg.Pool, userId: number, month: string): Promise<CopiedPlans> {
  return inTransaction(pool, async (client) => {
    const { rows } = await client.query<{ from: string | null }>(
      `SELECT to_char(max(period_month), 'YYYY-MM') AS from
         FROM category_plans WHERE user_id = $1 AND period_month < $2::date`,
      [userId, firstDay(month)],
    );
    const from = rows[0]?.from ?? null;
    const written =
      from === null
        ? null
        : await client.query(
            `INSERT INTO category_plans (user_id, category_id, period_month, currency, amount_minor)
             SELECT user_id, category_id, $2::date, currency, amount_minor
               FROM category_plans
              WHERE user_id = $1 AND period_month = $3::date
             ON CONFLICT (user_id, period_month, category_id, currency) DO NOTHING`,
            [userId, firstDay(month), firstDay(from)],
          );
    const period = await monthPeriod(client, userId, month);
    const lines = await budgetLines(client, userId, month, period);
    return { copied: written?.rowCount ?? 0, from, budget: { month, period, lines } };
  });
}
