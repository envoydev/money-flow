import type pg from 'pg';
import { AppError } from '../http/errors.ts';
import { foldName } from '../names/names.ts';
import { MAX_NAME, parseName } from '../names/parse-name.ts';
import type { CategoryKind } from '../periods/category-kinds.ts';
import type { Direction } from './repository.ts';

export type SavingRefusal = 'saving_needs_spend' | 'saving_unknown';

/** What a record is once it is written, as far as the saving that paid it goes. */
export interface PaidRecord {
  readonly direction: Direction;
  readonly storageId: number | null;
  readonly category: string | null;
  /** The name of the saving, in any case. */
  readonly saving: string | null;
}

export const savingSchema = { type: ['string', 'null'], maxLength: MAX_NAME } as const;

export function parseSaving(value: string | null | undefined): string | null {
  return value === undefined || value === null ? null : parseName(value, 'category');
}

/** SQL for the id of a user's saving by its name, both given as parameters; NULL when there is none. */
export function savingIdSql(user: string, name: string): string {
  return `(SELECT c.id FROM categories AS c
            WHERE c.user_id = ${user} AND c.kind = 'savings' AND lower(c.name) = lower(${name}::text))`;
}

/** Why the saving cannot pay the record, or null when it can or when none is named. */
export async function savingRefusal(
  client: pg.PoolClient,
  userId: number,
  { direction, storageId, category, saving }: PaidRecord,
): Promise<SavingRefusal | null> {
  if (saving === null) return null;
  if (direction !== 'spend' || storageId !== null) return 'saving_needs_spend';
  const { rows } = await client.query<{ id: number | null; kind: CategoryKind | null }>(
    `SELECT ${savingIdSql('$1', '$2')} AS id, category_kind($3) AS kind`,
    [userId, saving, category],
  );
  const inOtherSaving =
    rows[0]?.kind === 'savings' && category !== null && foldName(category) !== foldName(saving);
  if (inOtherSaving) return 'saving_needs_spend';
  return rows[0]?.id == null ? 'saving_unknown' : null;
}

export function savingRefused(why: SavingRefusal): AppError {
  const message =
    why === 'saving_unknown'
      ? 'Unknown saving.'
      : 'Only a spend with no account and in no other saving can be paid from a saving.';
  return new AppError(400, 'validation_failed', message, why);
}
