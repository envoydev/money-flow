import { hiddenTagSql } from '../periods/category-kinds.ts';
import { shownText } from '../translations/shown-text.ts';

export interface RecordFilter {
  readonly period?: string;
  /** The periods that start in this year, as the year totals count them. */
  readonly year?: number;
  /** A category name, or null for records with no category. A saving also finds the spends it paid. */
  readonly category?: string | null;
  /** A label in any spelling, or null for records with no label. */
  readonly label?: string | null;
  readonly account?: number;
  readonly flow?: 'deposit' | 'withdraw';
  readonly counted?: boolean;
  readonly cameBack?: boolean;
  readonly planned?: boolean;
  /** Looked for in the note, in the labels and in the Ukrainian text of a note, label or category. */
  readonly text?: string;
  /** Categories whose shown name holds the text; the browser knows the shown names. */
  readonly textCategories?: readonly string[];
}

export interface FilterSql {
  readonly where: string;
  readonly values: unknown[];
}

const categoryColumn = (
  column: 'name' | 'kind',
  link: 'category_id' | 'saving_id' = 'category_id',
): string =>
  `(SELECT c.${column} FROM categories AS c WHERE c.user_id = records.user_id AND c.id = records.${link})`;

/** SQL for the category name of a row of `records`. */
export const CATEGORY_NAME = categoryColumn('name');

/** SQL for the kind of that category; NULL for a record with none. */
export const CATEGORY_KIND = categoryColumn('kind');

/** SQL for the name of the saving that paid a row of `records`; NULL when none did. */
export const SAVING_NAME = categoryColumn('name', 'saving_id');

/** The labels a person sees on a row of `records`, as rows of `t`. */
export const VISIBLE_TAGS = `record_tags AS rt JOIN tags AS t ON t.user_id = rt.user_id AND t.id = rt.tag_id
  WHERE rt.record_id = records.id AND NOT ${hiddenTagSql('t.name', CATEGORY_NAME)}`;

function likePattern(text: string): string {
  return `%${text.replaceAll(/[\\%_]/g, '\\$&')}%`;
}

/** Every value is a bound parameter; the first one is always the user. */
export function filterSql(userId: number, filter: RecordFilter): FilterSql {
  const values: unknown[] = [];
  const bind = (value: unknown): string => `$${values.push(value)}`;
  const conditions = [`records.user_id = ${bind(userId)}`];

  if (filter.period !== undefined) conditions.push(`period_start = ${bind(filter.period)}::date`);
  if (filter.year !== undefined) {
    const year = bind(filter.year);
    conditions.push(
      `period_start >= make_date(${year}::int, 1, 1) AND period_start < make_date(${year}::int + 1, 1, 1)`,
    );
  }
  if (filter.category === null) conditions.push('category_id IS NULL');
  else if (filter.category !== undefined) {
    conditions.push(`(SELECT c.id FROM categories AS c
      WHERE c.user_id = $1 AND lower(c.name) = lower(${bind(filter.category)}::text)) IN (category_id, saving_id)`);
  }
  if (filter.label === null) conditions.push(`NOT EXISTS (SELECT 1 FROM ${VISIBLE_TAGS})`);
  else if (filter.label !== undefined) {
    conditions.push(
      `EXISTS (SELECT 1 FROM ${VISIBLE_TAGS} AND lower(t.name) = lower(${bind(filter.label)}::text))`,
    );
  }
  if (filter.account !== undefined) conditions.push(`storage_id = ${bind(filter.account)}`);
  if (filter.flow !== undefined) {
    const same = filter.flow === 'withdraw' ? '=' : '<>';
    conditions.push(`(direction IN ('spend', 'planned')) ${same} (amount_minor > 0)`);
  }
  if (filter.counted !== undefined) conditions.push(`counted = ${bind(filter.counted)}`);
  if (filter.cameBack !== undefined) conditions.push(`came_back = ${bind(filter.cameBack)}`);
  if (filter.planned !== undefined) {
    conditions.push(`direction ${filter.planned ? '=' : '<>'} 'planned'`);
  }
  if (filter.text !== undefined) {
    const pattern = bind(likePattern(filter.text));
    const names = bind(filter.textCategories ?? []);
    conditions.push(`(label ILIKE ${pattern}
      OR ${shownText('records')} ILIKE ${pattern}
      OR EXISTS (SELECT 1 FROM ${VISIBLE_TAGS} AND (t.name ILIKE ${pattern} OR t.name_uk ILIKE ${pattern}))
      OR category_id IN (SELECT c.id FROM categories AS c
                          WHERE c.user_id = $1
                            AND (c.name_uk ILIKE ${pattern}
                              OR lower(c.name) IN (SELECT lower(n) FROM unnest(${names}::text[]) AS n))))`);
  }
  return { where: conditions.join('\n        AND '), values };
}
