import type pg from 'pg';
import { blockKind } from '../periods/blocks.ts';

export interface Goal {
  readonly targetMinor: number;
  readonly dueOn: string | null;
}

export interface SavingsLine {
  readonly category: string;
  readonly kind: 'savings' | 'pot';
  /** Null for a saving that holds no money and no goal yet. */
  readonly currency: string | null;
  /** Null for a pot: the sheets never say what a pot held at the start. */
  readonly savedMinor: number | null;
  readonly depositsMinor: number;
  readonly withdrawalsMinor: number;
  readonly goal: Goal | null;
}

export interface GoalKey {
  readonly category: string;
  readonly currency: string;
}

export type GoalResult =
  | { readonly kind: 'set'; readonly categoryId: number; readonly goal: Goal }
  | { readonly kind: 'missing' }
  | { readonly kind: 'not-savings' };

interface SavingsRow {
  category: string;
  currency: string | null;
  saved: number;
  deposits: number;
  withdrawals: number;
  target: number | null;
  due_on: string | null;
}

const isSavings = (name: string): boolean => ['savings', 'pot'].includes(blockKind(name));

/**
 * Saved is the money carried into the latest period that has a carry-over, plus the moves from
 * that period on: a carry-over already holds every older move. A spend takes money out. A leg of
 * a move between accounts counts in no saving, as in the sums of the records.
 */
export async function listSavings(
  pool: pg.Pool,
  userId: number,
  period: string,
): Promise<SavingsLine[]> {
  const { rows } = await pool.query<SavingsRow>(
    `WITH kept AS (
       SELECT id, name FROM categories
        WHERE user_id = $1 AND (name LIKE 'savings:%' OR name LIKE 'pot:%' OR name = 'pot')
     ),
     moved AS (
       SELECT r.category_id, r.currency, r.period_start, r.direction = 'carry_over' AS carried,
              CASE WHEN r.direction = 'spend' THEN -r.amount_minor ELSE r.amount_minor END AS minor
         FROM records AS r
         JOIN kept AS k ON k.id = r.category_id
        WHERE r.user_id = $1 AND r.direction <> 'planned' AND r.move_id IS NULL
          AND r.period_start <= $2::date
     ),
     carried AS (
       SELECT category_id, currency, max(period_start) AS since
         FROM moved WHERE carried GROUP BY category_id, currency
     ),
     sums AS (
       SELECT m.category_id, m.currency,
              coalesce(sum(m.minor) FILTER (
                WHERE (c.since IS NULL OR m.period_start >= c.since)), 0)::BIGINT AS saved,
              coalesce(sum(m.minor) FILTER (
                WHERE NOT m.carried AND m.period_start = $2::date AND m.minor > 0), 0)::BIGINT AS deposits,
              coalesce(-sum(m.minor) FILTER (
                WHERE NOT m.carried AND m.period_start = $2::date AND m.minor < 0), 0)::BIGINT AS withdrawals
         FROM moved AS m
         LEFT JOIN carried AS c ON c.category_id = m.category_id AND c.currency = m.currency
        GROUP BY m.category_id, m.currency
     ),
     goals AS (
       SELECT category_id, currency, target_minor, due_on FROM savings_goals WHERE user_id = $1
     ),
     lines AS (
       SELECT coalesce(s.category_id, g.category_id) AS category_id,
              coalesce(s.currency, g.currency) AS currency,
              s.saved, s.deposits, s.withdrawals, g.target_minor, g.due_on
         FROM sums AS s
         FULL JOIN goals AS g ON g.category_id = s.category_id AND g.currency = s.currency
     )
     SELECT k.name AS category, l.currency, coalesce(l.saved, 0)::BIGINT AS saved,
            coalesce(l.deposits, 0)::BIGINT AS deposits,
            coalesce(l.withdrawals, 0)::BIGINT AS withdrawals, l.target_minor AS target, l.due_on
       FROM kept AS k
       LEFT JOIN lines AS l ON l.category_id = k.id
      ORDER BY k.name LIKE 'savings:%' DESC, lower(k.name), l.currency`,
    [userId, period],
  );
  return rows.map((row) => {
    const kind = row.category.startsWith('savings:') ? 'savings' : 'pot';
    return {
      category: row.category,
      kind,
      currency: row.currency,
      savedMinor: kind === 'savings' ? row.saved : null,
      depositsMinor: row.deposits,
      withdrawalsMinor: row.withdrawals,
      goal: row.target === null ? null : { targetMinor: row.target, dueOn: row.due_on },
    };
  });
}

export async function setGoal(
  pool: pg.Pool,
  userId: number,
  { category, currency }: GoalKey,
  goal: Goal,
): Promise<GoalResult> {
  const { rows } = await pool.query<{ id: number; name: string }>(
    'SELECT id, name FROM categories WHERE user_id = $1 AND lower(name) = lower($2)',
    [userId, category],
  );
  const found = rows[0];
  if (!found) return { kind: 'missing' };
  if (!isSavings(found.name)) return { kind: 'not-savings' };
  const saved = await pool.query<{ target_minor: number; due_on: string | null }>(
    `INSERT INTO savings_goals (user_id, category_id, currency, target_minor, due_on)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, category_id, currency)
     DO UPDATE SET target_minor = EXCLUDED.target_minor, due_on = EXCLUDED.due_on, updated_at = now()
     RETURNING target_minor, due_on`,
    [userId, found.id, currency, goal.targetMinor, goal.dueOn],
  );
  const row = saved.rows[0];
  if (!row) throw new Error('a saved goal came back empty');
  return {
    kind: 'set',
    categoryId: found.id,
    goal: { targetMinor: row.target_minor, dueOn: row.due_on },
  };
}

/** The category of the goal removed; null when there was none. */
export async function removeGoal(
  pool: pg.Pool,
  userId: number,
  { category, currency }: GoalKey,
): Promise<number | null> {
  const { rows } = await pool.query<{ category_id: number }>(
    `DELETE FROM savings_goals AS g USING categories AS c
      WHERE g.user_id = $1 AND g.currency = $3
        AND c.user_id = g.user_id AND c.id = g.category_id AND lower(c.name) = lower($2)
      RETURNING g.category_id`,
    [userId, category, currency],
  );
  return rows[0]?.category_id ?? null;
}
