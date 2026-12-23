import type pg from 'pg';
import { rollback } from '../db/transaction.ts';
import type { TextTranslation } from './rows.ts';

export interface SavedTexts {
  readonly added: number;
  readonly changed: number;
  readonly same: number;
}

export type TranslateResult =
  | { readonly kind: 'no-user' }
  | { readonly kind: 'done'; readonly saved: SavedTexts; readonly untranslated: number };

/** The user's different texts with a Cyrillic letter that have no Ukrainian text yet. */
export async function untranslatedTexts(
  client: pg.ClientBase,
  userId: number,
): Promise<readonly string[]> {
  const { rows } = await client.query<{ original: string }>(
    `SELECT s.original
       FROM (SELECT label AS original FROM records WHERE user_id = $1
             UNION
             SELECT label FROM balances WHERE user_id = $1) AS s
      WHERE s.original ~ '[\\u0400-\\u04FF]'
        AND NOT EXISTS (SELECT 1 FROM text_translations AS x
                         WHERE x.user_id = $1 AND x.original = s.original)`,
    [userId],
  );
  return rows.map(({ original }) => original);
}

export async function saveTexts(
  client: pg.ClientBase,
  userId: number,
  texts: readonly TextTranslation[],
): Promise<SavedTexts> {
  const { rows } = await client.query<{ added: boolean }>(
    `INSERT INTO text_translations AS x (user_id, original, uk)
     SELECT $1, * FROM unnest($2::text[], $3::text[])
     ON CONFLICT (user_id, original)
       DO UPDATE SET uk = EXCLUDED.uk, updated_at = now() WHERE x.uk <> EXCLUDED.uk
     RETURNING old.original IS NULL AS added`,
    [userId, texts.map(({ original }) => original), texts.map(({ uk }) => uk)],
  );
  const added = rows.filter((row) => row.added).length;
  return { added, changed: rows.length - added, same: texts.length - rows.length };
}

/** Saves the texts for one user, all of them or none; a dry run counts and saves nothing. */
export async function translateTexts(
  pool: pg.Pool,
  username: string,
  texts: readonly TextTranslation[],
  { dryRun }: { readonly dryRun: boolean },
): Promise<TranslateResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: users } = await client.query<{ id: number }>(
      'SELECT id FROM users WHERE username = $1 FOR SHARE',
      [username],
    );
    const userId = users[0]?.id;
    if (userId === undefined) {
      await rollback(client);
      return { kind: 'no-user' };
    }
    const saved = await saveTexts(client, userId, texts);
    const untranslated = (await untranslatedTexts(client, userId)).length;
    await client.query(dryRun ? 'ROLLBACK' : 'COMMIT');
    return { kind: 'done', saved, untranslated };
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}
