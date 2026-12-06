import type pg from 'pg';
import { hashPassword } from '../src/auth/password.ts';

export const TEST_PASSWORD = 'test password long enough';

export interface TestUser {
  readonly id: number;
  readonly username: string;
  readonly password: string;
}

export async function createTestUser(
  pool: pg.Pool,
  username: string,
  password: string = TEST_PASSWORD,
): Promise<TestUser> {
  const passwordHash = await hashPassword(password, { log2N: 10, r: 8, p: 1 });
  const { rows } = await pool.query<{ id: number }>(
    'INSERT INTO users (name, username, password_hash) VALUES ($1, $1, $2) RETURNING id',
    [username, passwordHash],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('test user insert returned no id');
  return { id, username, password };
}
