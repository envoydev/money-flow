import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { AppError } from '../http/errors.ts';
import { authOf } from './guard.ts';
import { verifyPassword } from './password.ts';

/** One count for all routes that ask for the current password, through `app.limitPasswordTries`. */
export const CURRENT_PASSWORD_LIMIT = {
  max: 5,
  timeWindow: '1 minute',
  keyGenerator: (request: FastifyRequest): string => String(authOf(request).user.id),
};

/** Its code is not `unauthenticated`, which would end the session in the web. */
export function currentPasswordWrong(): AppError {
  return new AppError(
    401,
    'invalid_credentials',
    'The current password is wrong.',
    'current_password_wrong',
  );
}

/** Answers the hash it checked, for `lockUserWithHash` in the write that follows. */
export async function checkCurrentPassword(
  pool: pg.Pool,
  userId: number,
  password: string,
  log: FastifyBaseLogger,
): Promise<string> {
  const { rows } = await pool.query<{ password_hash: string }>(
    'SELECT password_hash FROM users WHERE id = $1',
    [userId],
  );
  const hash = rows[0]?.password_hash;
  if (hash === undefined || !(await verifyPassword(hash, password))) {
    log.warn({ userId }, 'wrong current password');
    throw currentPasswordWrong();
  }
  return hash;
}

/** Refuses when the password changed after it was checked. */
export async function lockUserWithHash(
  client: pg.ClientBase,
  userId: number,
  checkedHash: string,
): Promise<void> {
  const { rowCount } = await client.query(
    'SELECT 1 FROM users WHERE id = $1 AND password_hash = $2 FOR UPDATE',
    [userId, checkedHash],
  );
  if (rowCount !== 1) throw currentPasswordWrong();
}
