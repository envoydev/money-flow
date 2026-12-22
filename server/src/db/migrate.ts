import { readFile, readdir } from 'node:fs/promises';
import type pg from 'pg';
import { rollback } from './transaction.ts';

export interface MigrateLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface MigrateOptions {
  readonly upTo?: number;
  readonly log?: MigrateLogger;
  readonly dir?: URL;
}

interface Migration {
  readonly version: number;
  readonly upFile: string;
  readonly downFile: string;
}

const DEFAULT_DIR = new URL('../../migrations/', import.meta.url);
const LOCK_KEY = 727_274_401;
const LOCK_WAIT_WARN_MS = 5_000;
const FILE_PATTERN = /^(\d{4})_[a-z0-9_]+\.up\.sql$/;

async function listMigrations(dir: URL): Promise<Migration[]> {
  const names = await readdir(dir);
  const migrations: Migration[] = [];
  for (const name of names) {
    const match = FILE_PATTERN.exec(name);
    if (!match?.[1]) continue;
    const downFile = name.replace(/\.up\.sql$/, '.down.sql');
    if (!names.includes(downFile)) {
      throw new Error(`migration ${name} has no down file`);
    }
    migrations.push({ version: Number(match[1]), upFile: name, downFile });
  }
  return migrations.sort((a, b) => a.version - b.version);
}

async function withLock<T>(
  pool: pg.Pool,
  log: MigrateLogger | undefined,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    const started = Date.now();
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    const waitedMs = Date.now() - started;
    if (waitedMs > LOCK_WAIT_WARN_MS) log?.warn({ waitedMs }, 'waited for the migration lock');
    try {
      await client.query(
        `CREATE TABLE IF NOT EXISTS schema_migrations (
           version INT PRIMARY KEY,
           applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
         )`,
      );
      return await work(client);
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]);
    }
  } finally {
    client.release();
  }
}

async function applied(client: pg.PoolClient): Promise<Set<number>> {
  const { rows } = await client.query<{ version: number }>('SELECT version FROM schema_migrations');
  return new Set(rows.map((row) => row.version));
}

async function inTransaction(client: pg.PoolClient, work: () => Promise<void>): Promise<void> {
  await client.query('BEGIN');
  try {
    await work();
    await client.query('COMMIT');
  } catch (error) {
    await rollback(client);
    throw error;
  }
}

export async function migrate(pool: pg.Pool, options: MigrateOptions = {}): Promise<void> {
  const dir = options.dir ?? DEFAULT_DIR;
  const migrations = await listMigrations(dir);
  await withLock(pool, options.log, async (client) => {
    const done = await applied(client);
    for (const migration of migrations) {
      if (options.upTo !== undefined && migration.version > options.upTo) break;
      if (done.has(migration.version)) continue;
      const sql = await readFile(new URL(migration.upFile, dir), 'utf8');
      await inTransaction(client, async () => {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [
          migration.version,
        ]);
      });
      options.log?.info({ version: migration.version }, 'migration applied');
    }
  });
}

export async function down(
  pool: pg.Pool,
  to: number,
  options: Omit<MigrateOptions, 'upTo'> = {},
): Promise<void> {
  const dir = options.dir ?? DEFAULT_DIR;
  const migrations = await listMigrations(dir);
  await withLock(pool, options.log, async (client) => {
    const done = await applied(client);
    for (const migration of migrations.toReversed()) {
      if (migration.version <= to) break;
      if (!done.has(migration.version)) continue;
      const sql = await readFile(new URL(migration.downFile, dir), 'utf8');
      await inTransaction(client, async () => {
        await client.query(sql);
        await client.query('DELETE FROM schema_migrations WHERE version = $1', [migration.version]);
      });
      options.log?.info({ version: migration.version }, 'migration reverted');
    }
  });
}
