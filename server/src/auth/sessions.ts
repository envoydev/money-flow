import { createHash, randomBytes } from 'node:crypto';
import type pg from 'pg';
import { inTransaction } from '../db/transaction.ts';

export const SESSION_SECONDS = 30 * 24 * 60 * 60;
// A used session slides back to SESSION_SECONDS at most once a day, not on every request.
const RENEW_AFTER_SECONDS = 24 * 60 * 60;

export interface AuthUser {
  readonly id: number;
  readonly username: string;
  readonly name: string;
}

export interface LoginUser extends AuthUser {
  readonly passwordHash: string;
}

export interface ActiveSession {
  readonly sessionId: number;
  readonly user: AuthUser;
  readonly xsrfHash: Buffer;
  readonly renewDue: boolean;
}

export interface IssuedSession {
  readonly token: string;
  readonly xsrf: string;
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

export async function findLoginUser(pool: pg.Pool, username: string): Promise<LoginUser | null> {
  const { rows } = await pool.query<{
    id: number;
    username: string;
    name: string;
    password_hash: string;
  }>('SELECT id, username, name, password_hash FROM users WHERE username = $1', [username]);
  const row = rows[0];
  return row
    ? { id: row.id, username: row.username, name: row.name, passwordHash: row.password_hash }
    : null;
}

export async function deleteExpiredSessions(pool: pg.Pool, userId: number): Promise<void> {
  await pool.query('DELETE FROM sessions WHERE user_id = $1 AND expires_at <= now()', [userId]);
}

/** Answers null when the password changed after it was checked; the lock waits for a change in progress. */
export async function createSession(
  pool: pg.Pool,
  user: Pick<LoginUser, 'id' | 'passwordHash'>,
): Promise<IssuedSession | null> {
  const token = newToken();
  const xsrf = newToken();
  const { rowCount } = await pool.query(
    `INSERT INTO sessions (user_id, token_hash, xsrf_hash, expires_at)
     SELECT id, $3, $4, now() + make_interval(secs => $5)
       FROM users WHERE id = $1 AND password_hash = $2 FOR SHARE`,
    [user.id, user.passwordHash, sha256(token), sha256(xsrf), SESSION_SECONDS],
  );
  return rowCount === 1 ? { token, xsrf } : null;
}

export async function findActiveSession(
  pool: pg.Pool,
  token: string,
): Promise<ActiveSession | null> {
  const { rows } = await pool.query<{
    session_id: number;
    xsrf_hash: Buffer;
    renew_due: boolean;
    id: number;
    username: string;
    name: string;
  }>(
    `SELECT s.id AS session_id, s.xsrf_hash,
            s.expires_at < now() + make_interval(secs => $2) AS renew_due,
            u.id, u.username, u.name
       FROM sessions AS s
       JOIN users AS u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token), SESSION_SECONDS - RENEW_AFTER_SECONDS],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    sessionId: row.session_id,
    xsrfHash: row.xsrf_hash,
    renewDue: row.renew_due,
    user: { id: row.id, username: row.username, name: row.name },
  };
}

export async function renewSession(pool: pg.Pool, sessionId: number): Promise<void> {
  await pool.query(
    'UPDATE sessions SET expires_at = now() + make_interval(secs => $2) WHERE id = $1',
    [sessionId, SESSION_SECONDS],
  );
}

export async function replaceXsrf(pool: pg.Pool, sessionId: number): Promise<string> {
  const xsrf = newToken();
  await pool.query('UPDATE sessions SET xsrf_hash = $2 WHERE id = $1', [sessionId, sha256(xsrf)]);
  return xsrf;
}

export async function deleteSession(pool: pg.Pool, sessionId: number): Promise<void> {
  await pool.query('DELETE FROM sessions WHERE id = $1', [sessionId]);
}

/** Sets the hash and ends the other sessions and the reset links; answers how many sessions ended. */
export async function replacePassword(
  client: pg.ClientBase,
  userId: number,
  passwordHash: string,
  keepSessionId: number | null,
): Promise<number> {
  await client.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [
    userId,
    passwordHash,
  ]);
  await client.query(
    `DELETE FROM password_resets
      WHERE email_id IN (SELECT id FROM user_emails WHERE user_id = $1)`,
    [userId],
  );
  const ended = await client.query(
    'DELETE FROM sessions WHERE user_id = $1 AND id IS DISTINCT FROM $2',
    [userId, keepSessionId],
  );
  return ended.rowCount ?? 0;
}

/**
 * Ends every session of the user, so a lost device or a leaked password is shut out. The email goes
 * too: whoever knew the password could have set their own and would get the next reset link.
 */
export async function changePassword(
  pool: pg.Pool,
  userId: number,
  passwordHash: string,
): Promise<{ readonly ended: number; readonly emailRemoved: boolean }> {
  return inTransaction(pool, async (client) => {
    const ended = await replacePassword(client, userId, passwordHash, null);
    const emails = await client.query('DELETE FROM user_emails WHERE user_id = $1', [userId]);
    return { ended, emailRemoved: emails.rowCount !== 0 };
  });
}
