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

export type BlockKind = 'sheet' | 'pot' | 'savings' | 'custom' | 'none';

const SHEET_NAMES: ReadonlySet<string> = new Set(SHEET_BLOCKS);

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

export function blockKind(name: string | null): BlockKind {
  if (name === null) return 'none';
  if (SHEET_NAMES.has(name)) return 'sheet';
  if (name === 'pot' || name.startsWith('pot:')) return 'pot';
  if (name.startsWith('savings:')) return 'savings';
  return 'custom';
}

/** The sheet blocks in workbook order, then pots, savings and other blocks by name, then no block. */
export function compareBlocks(a: string | null, b: string | null): number {
  const kindA = blockKind(a);
  const kindB = blockKind(b);
  if (kindA !== kindB) return KIND_RANK[kindA] - KIND_RANK[kindB];
  if (a === null || b === null) return 0;
  if (kindA === 'sheet') return SHEET_BLOCKS.indexOf(a as never) - SHEET_BLOCKS.indexOf(b as never);
  return a < b ? -1 : a > b ? 1 : 0;
}
