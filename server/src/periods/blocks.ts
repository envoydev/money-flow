export const SHEET_BLOCKS = [
  'income',
  'carry_over',
  'mandatory',
  'planned',
  'subscriptions',
  'daily',
  'personal',
  'apartment',
  'cash_ledger',
] as const;

/** What a category is, as PostgreSQL computes it from the name (`categories.kind`). */
export type CategoryKind = 'sheet' | 'pot' | 'savings' | 'custom';

/** What the name of a new category starts with to be of that kind; `category_kind` reads it. */
export const KIND_PREFIXES = { savings: 'savings:', pot: 'pot:' } as const;

export type BlockKind = CategoryKind | 'none';

/** The flags the sheets import tags a record with; never a label of the user's own. */
export const FLAG_TAGS = ['pot', 'savings', 'not_counted'] as const;

const FLAG_NAMES: ReadonlySet<string> = new Set(FLAG_TAGS);

export function isFlagTag(name: string): boolean {
  return FLAG_NAMES.has(name.toLowerCase());
}

/**
 * SQL that is true for a tag the record list hides: a flag, or the block key an older import
 * put on each record of that block. Both arguments are SQL expressions.
 */
export function hiddenTagSql(tagName: string, categoryName: string): string {
  return `(lower(${tagName}) = ANY('{${FLAG_TAGS.join(',')}}'::text[])
           OR (${tagName} = ${categoryName} AND ${tagName} = ANY('{${SHEET_BLOCKS.join(',')}}'::text[])) IS TRUE)`;
}

const KIND_RANK: Record<BlockKind, number> = { sheet: 0, pot: 1, savings: 2, custom: 3, none: 4 };

interface NamedKind {
  readonly name: string | null;
  readonly kind: BlockKind;
}

/** The sheet blocks in workbook order, then pots, savings and other blocks by name, then no block. */
export function compareBlocks(a: NamedKind, b: NamedKind): number {
  if (a.kind !== b.kind) return KIND_RANK[a.kind] - KIND_RANK[b.kind];
  if (a.name === null || b.name === null) return 0;
  if (a.kind === 'sheet')
    return SHEET_BLOCKS.indexOf(a.name as never) - SHEET_BLOCKS.indexOf(b.name as never);
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}
