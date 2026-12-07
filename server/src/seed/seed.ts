import type pg from 'pg';
import { hashPassword } from '../auth/password.ts';
import type { SeedConfig } from '../config.ts';
import { compareImport, readExponents, readImported } from '../sheets-import/check.ts';
import { readExtraction } from '../sheets-import/extraction.ts';
import { loadExtraction, type ImportCounts } from '../sheets-import/repository.ts';

export interface SeedLogger {
  info(obj: object, msg: string): void;
}

export type SeedResult =
  | { readonly kind: 'skipped' }
  | { readonly kind: 'seeded'; readonly userId: number; readonly counts: ImportCounts };

export class SeedCheckError extends Error {
  override name = 'SeedCheckError';
}

const SEED_LOCK_KEY = 727_274_402;
const SKIPPED: SeedResult = { kind: 'skipped' };

async function hasUsers(db: pg.Pool | pg.PoolClient): Promise<boolean> {
  const { rows } = await db.query('SELECT 1 FROM users LIMIT 1');
  return rows.length > 0;
}

// Runs only while the users table is empty: a later run would replace imported records
// that were edited in the app.
export async function seedFirstUser(
  pool: pg.Pool,
  seed: SeedConfig,
  log: SeedLogger,
): Promise<SeedResult> {
  if (await hasUsers(pool)) {
    log.info({}, 'seed skipped - users exist');
    return SKIPPED;
  }
  const extraction = await readExtraction(seed.dir);
  const passwordHash = await hashPassword(seed.password);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [SEED_LOCK_KEY]);
    if (await hasUsers(client)) {
      await client.query('ROLLBACK');
      log.info({}, 'seed skipped - users exist');
      return SKIPPED;
    }
    const { rows } = await client.query<{ id: number }>(
      'INSERT INTO users (name, username, password_hash) VALUES ($1, $1, $2) RETURNING id',
      [seed.username, passwordHash],
    );
    const userId = rows[0]?.id;
    if (userId === undefined) throw new Error('seed: the user insert returned no id');
    const counts = await loadExtraction(client, userId, extraction);
    const report = compareImport(
      extraction,
      await readImported(client, userId),
      await readExponents(client),
    );
    if (!report.passed) {
      throw new SeedCheckError(
        `seed check did not pass (${report.differences.length} record differences, totals included in sheets:check) - nothing was kept`,
      );
    }
    await client.query('COMMIT');
    log.info(
      {
        userId,
        records: counts.records,
        balances: counts.balances,
        flags: counts.flags,
        missingLabels: report.missingLabels.length,
      },
      'seed loaded',
    );
    return { kind: 'seeded', userId, counts };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
