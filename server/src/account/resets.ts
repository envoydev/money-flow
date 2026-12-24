import type pg from 'pg';
import { newToken, replacePassword, sha256 } from '../auth/sessions.ts';
import { inTransaction } from '../db/transaction.ts';

const RESET_SECONDS = 30 * 60;
/** So nobody can flood the mailbox of a user from many addresses. */
const MAX_WORKING_LINKS = 3;

export type NewReset =
  | { readonly userId: number; readonly email: string; readonly token: string }
  | { readonly refused: 'unknown_email' | 'too_many_links' };

/** Answers the stored address, which is the one to write to, not the typed one. */
export async function createReset(pool: pg.Pool, typedEmail: string): Promise<NewReset> {
  return inTransaction(pool, async (client) => {
    const owner = await client.query<{ id: number }>(
      `SELECT u.id
         FROM users AS u
         JOIN user_emails AS e ON e.user_id = u.id
        WHERE lower(e.email) = lower($1) AND e.confirmed_at IS NOT NULL
          FOR UPDATE OF u`,
      [typedEmail],
    );
    const userId = owner.rows[0]?.id;
    // The email can be gone by the time the lock is held, so it is read again under it.
    const stored = await client.query<{ id: number; email: string }>(
      `SELECT id, email FROM user_emails
        WHERE user_id = $1 AND lower(email) = lower($2) AND confirmed_at IS NOT NULL`,
      [userId ?? null, typedEmail],
    );
    const found = stored.rows[0];
    if (userId === undefined || !found) return { refused: 'unknown_email' };
    await client.query('DELETE FROM password_resets WHERE email_id = $1 AND expires_at <= now()', [
      found.id,
    ]);
    const working = await client.query('SELECT 1 FROM password_resets WHERE email_id = $1', [
      found.id,
    ]);
    if ((working.rowCount ?? 0) >= MAX_WORKING_LINKS) return { refused: 'too_many_links' };
    const token = newToken();
    await client.query(
      `INSERT INTO password_resets (email_id, token_hash, expires_at)
       VALUES ($1, $2, now() + make_interval(secs => $3))`,
      [found.id, sha256(token), RESET_SECONDS],
    );
    return { userId, email: found.email, token };
  });
}

export async function deleteReset(pool: pg.Pool, token: string): Promise<void> {
  await pool.query('DELETE FROM password_resets WHERE token_hash = $1', [sha256(token)]);
}

export async function findResetUser(pool: pg.Pool, token: string): Promise<number | null> {
  const { rows } = await pool.query<{ user_id: number }>(
    `SELECT e.user_id
       FROM password_resets AS r
       JOIN user_emails AS e ON e.id = r.email_id
      WHERE r.token_hash = $1 AND r.expires_at > now()`,
    [sha256(token)],
  );
  return rows[0]?.user_id ?? null;
}

/** Answers false when the link was used, or ended, after `findResetUser` found it. */
export async function resetPassword(
  pool: pg.Pool,
  userId: number,
  token: string,
  passwordHash: string,
): Promise<boolean> {
  return inTransaction(pool, async (client) => {
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const used = await client.query(
      'DELETE FROM password_resets WHERE token_hash = $1 AND expires_at > now()',
      [sha256(token)],
    );
    if (used.rowCount !== 1) return false;
    await replacePassword(client, userId, passwordHash, null);
    return true;
  });
}
