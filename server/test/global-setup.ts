import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import pg from 'pg';

export function testEnvFile(env: Readonly<Record<string, string | undefined>>): string {
  const folder = env['MONEY_FLOW_PRIVATE'];
  if (!folder) return fileURLToPath(new URL('../../private/.env.test', import.meta.url));
  return join(folder.startsWith('~/') ? join(homedir(), folder.slice(2)) : folder, '.env.test');
}

export function loadTestEnv(): Record<string, string> {
  const parsed = parseEnv(readFileSync(testEnvFile(process.env), 'utf8'));
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (value !== undefined) env[key] = value;
  }
  const database = process.env['MONEY_FLOW_TEST_DATABASE'];
  if (database) env['PGDATABASE'] = database;
  return env;
}

export function assertTestDatabase(env: Readonly<Record<string, string | undefined>>): void {
  const { PGDATABASE, PGHOST, PGPORT } = env;
  if (!PGDATABASE?.endsWith('_test')) {
    throw new Error('refusing to touch a database whose name does not end in _test');
  }
  if (PGHOST !== 'localhost' && PGHOST !== '127.0.0.1') {
    throw new Error('refusing to touch a database that is not on localhost');
  }
  if (PGPORT !== '55432') {
    throw new Error('refusing to touch a database that is not on port 55432');
  }
}

export default async function setup(): Promise<void> {
  const env = loadTestEnv();
  Object.assign(process.env, env);
  assertTestDatabase(env);
  const database = env['PGDATABASE'] ?? '';
  const admin = new pg.Client({ database: 'postgres' });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${pg.escapeIdentifier(database)} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(database)}`);
  } finally {
    await admin.end();
  }
}
