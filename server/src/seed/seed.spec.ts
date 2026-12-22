import { rm } from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { aRecord, anExtraction, writeExtraction } from '../../test/extraction.ts';
import { createTestUser } from '../../test/users.ts';
import { verifyPassword } from '../auth/password.ts';
import { migrate } from '../db/migrate.ts';
import type { CheckReport } from '../sheets-import/check.ts';
import { seedFirstUser, SeedCheckError } from './seed.ts';

const pool = createTestPool();
const PASSWORD = 'zz-seed-password-long-enough';
const silent = { info: () => undefined };
const dirs: string[] = [];

async function folder(...args: Parameters<typeof writeExtraction>): Promise<string> {
  const dir = await writeExtraction(...args);
  dirs.push(dir);
  return dir;
}

function seedOf(dir: string) {
  return { username: 'zz-owner', password: PASSWORD, dir };
}

async function count(table: 'users' | 'records' | 'balances'): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0]?.n ?? -1;
}

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  await pool.query('TRUNCATE source_files RESTART IDENTITY CASCADE');
});

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

afterAll(async () => {
  await pool.end();
});

describe('seedFirstUser', () => {
  it('creates the user and loads the whole history on an empty database', async () => {
    const fixture = anExtraction();
    const result = await seedFirstUser(pool, seedOf(await folder(fixture)), silent);

    expect(result.kind).toBe('seeded');
    expect(await count('users')).toBe(1);
    expect(await count('records')).toBe(fixture.records.length);
    expect(await count('balances')).toBe(fixture.balances.length);
    const { rows } = await pool.query<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE username = $1',
      ['zz-owner'],
    );
    expect(await verifyPassword(rows[0]?.password_hash ?? '', PASSWORD)).toBe(true);
  });

  it('skips a second run and changes nothing', async () => {
    const seed = seedOf(await folder(anExtraction()));
    await seedFirstUser(pool, seed, silent);
    const records = await count('records');

    const again = await seedFirstUser(pool, seed, silent);

    expect(again.kind).toBe('skipped');
    expect(await count('users')).toBe(1);
    expect(await count('records')).toBe(records);
  });

  it('skips when another user already exists and creates no user', async () => {
    await createTestUser(pool, 'zz-other');

    const result = await seedFirstUser(pool, seedOf(await folder(anExtraction())), silent);

    expect(result.kind).toBe('skipped');
    expect(await count('users')).toBe(1);
    expect(await count('records')).toBe(0);
  });

  it('says which parts differ when the check does not pass, with counts only', () => {
    const report = {
      differences: [
        { kind: 'record', extractId: 'ZZ-1', field: 'amount' },
        { kind: 'record', extractId: 'ZZ-2', field: 'amount' },
        { kind: 'flag', extractId: 'ZZ-3', field: 'missing in database' },
      ],
      categoryTotals: { groups: 4, differing: [] },
      tagTotals: { groups: 4, differing: [{ name: 'ZZ-label' }] },
    } as unknown as CheckReport;

    expect(new SeedCheckError(report).message).toBe(
      'seed check did not pass (2 records, 0 balances, 1 flags, 0 category totals and 1 label totals differ) - nothing was kept',
    );
  });

  it('fails on a folder with no records.jsonl and leaves no user', async () => {
    const dir = await folder(anExtraction(), ['records.jsonl']);

    await expect(seedFirstUser(pool, seedOf(dir), silent)).rejects.toThrow(/records\.jsonl/);
    expect(await count('users')).toBe(0);
  });

  it('fails on a currency the database does not know and leaves no user', async () => {
    const fixture = anExtraction();
    fixture.records.push(aRecord({ id: 'aaaaaaaaaaaaaaz9', currency: 'ZZZ' }));

    await expect(seedFirstUser(pool, seedOf(await folder(fixture)), silent)).rejects.toThrow(
      /currency/,
    );
    expect(await count('users')).toBe(0);
    expect(await count('records')).toBe(0);
  });

  it('starts a seeded app even when the seed folder is gone', async () => {
    const dir = await folder(anExtraction());
    await seedFirstUser(pool, seedOf(dir), silent);
    await rm(dir, { recursive: true, force: true });

    const result = await seedFirstUser(pool, seedOf(dir), silent);

    expect(result.kind).toBe('skipped');
  });
});
