import type pg from 'pg';
import { CATEGORY_KIND, filterSql, type RecordFilter, VISIBLE_TAGS } from './filter.ts';

export interface Sums {
  readonly incomeMinor: number;
  readonly spendMinor: number;
  readonly savedMinor: number;
  readonly takenMinor: number;
  readonly setAsideMinor: number;
  readonly carriedMinor: number;
  readonly plannedMinor: number;
}

export interface CurrencySums extends Sums {
  readonly currency: string;
}

export interface Summary {
  readonly count: number;
  readonly totals: readonly CurrencySums[];
}

export interface LabelSums extends CurrencySums {
  readonly label: string | null;
  readonly count: number;
}

const MAX_LABEL_LINES = 100;

/** The columns SUM_COLUMNS reads, from `records`. */
export const SUM_SOURCE = `currency, direction, counted, move_id, amount_minor, saving_id,
  ${CATEGORY_KIND} IS NOT DISTINCT FROM 'savings' AS in_savings`;

const sumOf = (condition: string, name: string, amount = 'amount_minor'): string =>
  `COALESCE(sum(${amount}) FILTER (WHERE counted AND ${condition}), 0)::BIGINT AS "${name}"`;

export const INCOME_COLUMN = sumOf("direction = 'income'", 'incomeMinor');
export const SPEND_COLUMN = sumOf("direction = 'spend'", 'spendMinor');

/**
 * Counted sums by what the money did; a leg of a move is in none, because the other leg takes it back.
 * A spend that a saving paid is in two: as spent, and as taken, which puts its money back into what is left.
 */
export const SUM_COLUMNS = [
  INCOME_COLUMN,
  SPEND_COLUMN,
  sumOf(
    "direction = 'transfer' AND in_savings AND move_id IS NULL AND amount_minor > 0",
    'savedMinor',
  ),
  sumOf(
    `((direction = 'transfer' AND in_savings AND move_id IS NULL AND amount_minor < 0)
      OR (direction = 'spend' AND saving_id IS NOT NULL))`,
    'takenMinor',
    "CASE WHEN direction = 'spend' THEN amount_minor ELSE -amount_minor END",
  ),
  sumOf("direction = 'transfer' AND NOT in_savings AND move_id IS NULL", 'setAsideMinor'),
  sumOf("direction = 'carry_over'", 'carriedMinor'),
  sumOf("direction = 'planned'", 'plannedMinor'),
].join(',\n         ');

export async function summarize(
  pool: pg.Pool,
  userId: number,
  filter: RecordFilter,
): Promise<Summary> {
  const { where, values } = filterSql(userId, filter);
  const { rows } = await pool.query<CurrencySums & { count: number }>(
    `WITH mine AS (SELECT ${SUM_SOURCE} FROM records WHERE ${where})
     SELECT currency, count(*)::INT AS count,
         ${SUM_COLUMNS}
       FROM mine
      GROUP BY currency
      ORDER BY currency`,
    values,
  );
  return {
    count: rows.reduce((sum, row) => sum + row.count, 0),
    totals: rows.map(({ count: _count, ...sums }) => sums),
  };
}

export async function summarizeByLabel(
  pool: pg.Pool,
  userId: number,
  filter: RecordFilter,
): Promise<LabelSums[]> {
  const { where, values } = filterSql(userId, filter);
  const { rows } = await pool.query<LabelSums>(
    `WITH mine AS (
       SELECT ${SUM_SOURCE}, shown.name AS label
         FROM records
         LEFT JOIN LATERAL (SELECT t.name FROM ${VISIBLE_TAGS}) AS shown ON TRUE
        WHERE ${where}
     )
     SELECT label, currency, count(*)::INT AS count,
         ${SUM_COLUMNS}
       FROM mine
      GROUP BY label, currency
      ORDER BY label IS NULL, "spendMinor" DESC, "setAsideMinor" DESC, label, currency
      LIMIT ${MAX_LABEL_LINES}`,
    values,
  );
  return rows;
}
