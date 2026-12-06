import type pg from 'pg';
import { parsePgConfig } from '../src/config.ts';
import { createPool } from '../src/db/pool.ts';
import { assertTestDatabase } from './global-setup.ts';

export function createTestPool(): pg.Pool {
  assertTestDatabase(process.env);
  return createPool(parsePgConfig(process.env), {
    error: (obj, msg) => {
      throw new Error(msg, { cause: obj });
    },
  });
}

export async function resetDatabase(pool: pg.Pool): Promise<void> {
  assertTestDatabase(process.env);
  await pool.query('DROP SCHEMA public CASCADE');
  await pool.query('CREATE SCHEMA public');
}

export async function tableNames(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name <> 'schema_migrations'
     ORDER BY table_name`,
  );
  return rows.map((row) => row.table_name);
}

export async function appliedVersions(pool: pg.Pool): Promise<number[]> {
  const { rows } = await pool.query<{ version: number }>(
    'SELECT version FROM schema_migrations ORDER BY version',
  );
  return rows.map((row) => row.version);
}

export async function truncateUsers(pool: pg.Pool): Promise<void> {
  assertTestDatabase(process.env);
  await pool.query('TRUNCATE users RESTART IDENTITY CASCADE');
}
