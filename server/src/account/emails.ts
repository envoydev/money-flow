import type pg from 'pg';
import { lockUserWithHash } from '../auth/current-password.ts';
import { newToken, sha256 } from '../auth/sessions.ts';
import { inTransaction } from '../db/transaction.ts';
import { AppError } from '../http/errors.ts';

const CONFIRM_SECONDS = 24 * 60 * 60;

export interface Emails {
  readonly email: string | null;
  readonly waitingEmail: string | null;
}

export async function readEmails(pool: pg.Pool, userId: number): Promise<Emails> {
  const { rows } = await pool.query<{ email: string; confirmed: boolean }>(
    'SELECT email, confirmed_at IS NOT NULL AS confirmed FROM user_emails WHERE user_id = $1',
    [userId],
  );
  return {
    email: rows.find((row) => row.confirmed)?.email ?? null,
    waitingEmail: rows.find((row) => !row.confirmed)?.email ?? null,
  };
}

async function lockUser(client: pg.ClientBase, userId: number): Promise<void> {
  await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
}

async function deleteWaiting(client: pg.ClientBase, userId: number): Promise<void> {
  await client.query('DELETE FROM user_emails WHERE user_id = $1 AND confirmed_at IS NULL', [
    userId,
  ]);
}

/** Answers the token of the confirmation link, or null when the address is confirmed already. */
export async function saveEmail(
  pool: pg.Pool,
  userId: number,
  checkedHash: string,
  email: string,
): Promise<string | null> {
  return inTransaction(pool, async (client) => {
    await lockUserWithHash(client, userId, checkedHash);
    // Two users who save each other's address at once would lock each other row by row.
    await client.query('LOCK TABLE user_emails IN SHARE ROW EXCLUSIVE MODE');
    await deleteWaiting(client, userId);
    const respelled = await client.query(
      `UPDATE user_emails SET email = $2
        WHERE user_id = $1 AND confirmed_at IS NOT NULL AND lower(email) = lower($2)`,
      [userId, email],
    );
    if (respelled.rowCount === 1) return null;
    await client.query(
      `DELETE FROM user_emails
        WHERE lower(email) = lower($1) AND confirmed_at IS NULL AND confirm_expires_at <= now()`,
      [email],
    );
    const token = newToken();
    // A raised unique violation would write the address to PostgreSQL's own log.
    const { rowCount } = await client.query(
      `INSERT INTO user_emails (user_id, email, confirm_hash, confirm_expires_at)
       VALUES ($1, $2, $3, now() + make_interval(secs => $4))
       ON CONFLICT (lower(email)) DO NOTHING`,
      [userId, email, sha256(token), CONFIRM_SECONDS],
    );
    if (rowCount !== 1) {
      throw new AppError(409, 'conflict', 'Another user has this email.', 'email_taken');
    }
    return token;
  });
}

/** Works only for the user who saved the email, so a mistyped address cannot be confirmed by its owner. */
export async function confirmEmail(pool: pg.Pool, userId: number, token: string): Promise<boolean> {
  return inTransaction(pool, async (client) => {
    await lockUser(client, userId);
    const { rows } = await client.query<{ id: number }>(
      `SELECT id FROM user_emails
        WHERE user_id = $1 AND confirm_hash = $2 AND confirm_expires_at > now()`,
      [userId, sha256(token)],
    );
    const waiting = rows[0];
    if (!waiting) return false;
    await client.query('DELETE FROM user_emails WHERE user_id = $1 AND confirmed_at IS NOT NULL', [
      userId,
    ]);
    await client.query(
      `UPDATE user_emails
          SET confirmed_at = now(), confirm_hash = NULL, confirm_expires_at = NULL
        WHERE id = $1`,
      [waiting.id],
    );
    return true;
  });
}

export async function removeEmails(pool: pg.Pool, userId: number): Promise<void> {
  await inTransaction(pool, async (client) => {
    await lockUser(client, userId);
    await client.query('DELETE FROM user_emails WHERE user_id = $1', [userId]);
  });
}
