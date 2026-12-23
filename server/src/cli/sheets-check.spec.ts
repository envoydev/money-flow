import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { aRecord, anExtraction, writeExtraction } from '../../test/extraction.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { migrate } from '../db/migrate.ts';
import { readExtraction } from '../sheets-import/extraction.ts';
import { importSheets } from '../sheets-import/repository.ts';
import { runSheetsCheck } from './sheets-check.ts';

const pool = createTestPool();
const dirs: string[] = [];
let alice: TestUser;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  await pool.query('TRUNCATE source_files RESTART IDENTITY CASCADE');
  alice = await createTestUser(pool, 'alice');
});

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

afterAll(async () => {
  await pool.end();
});

async function importedDir(): Promise<string> {
  const fixture = anExtraction();
  fixture.records[0] = aRecord({ category: 'daily', tags: ['daily'] });
  const dir = await writeExtraction(fixture);
  dirs.push(dir);
  await importSheets(pool, 'alice', await readExtraction(dir), { dryRun: false });
  return dir;
}

function io() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    deps: {
      pool,
      out: (line: string) => out.push(line),
      err: (line: string) => err.push(line),
    },
  };
}

describe('runSheetsCheck', () => {
  it('passes, prints counts only and lists the record with no label in the report', async () => {
    const dir = await importedDir();
    await pool.query(
      `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label)
       VALUES ($1, '2026-03-20', '2026-03-20', '2026-03-20', 4200, 'UAH', 'spend', 'ZZ-typed in the app')`,
      [alice.id],
    );
    const { out, err, deps } = io();

    const code = await runSheetsCheck(['alice', dir], deps);

    expect({ code, err }).toEqual({ code: 0, err: [] });
    expect(out).toContain('records: expected 3, in database 3, matching 3');
    expect(out).toContain('missing labels: 1 daily or mandatory records with no label');
    expect(out.join('\n')).not.toContain('ZZ-');
    const report = await readFile(join(dir, 'migration-check.md'), 'utf8');
    expect(report).toContain('ZZ-coffee');
  });

  it('fails and names the field when a database amount differs', async () => {
    const dir = await importedDir();
    await pool.query(
      `UPDATE records SET amount_minor = amount_minor + 1
       WHERE source_cell_id = (SELECT id FROM source_cells WHERE extract_id = 'aaaaaaaaaaaaaaa1')`,
    );
    const { out, deps } = io();

    const code = await runSheetsCheck(['alice', dir], deps);

    expect(code).toBe(1);
    expect(out.find((line) => line.startsWith('differences:'))).toContain('amount 1');
  });

  it('passes with a classified record and prints how many you classified', async () => {
    const dir = await importedDir();
    await pool.query(
      `UPDATE records SET user_classified_at = now(), category_id = NULL
        WHERE source_cell_id = (SELECT id FROM source_cells WHERE extract_id = 'aaaaaaaaaaaaaaa1')`,
    );
    const { out, deps } = io();

    const code = await runSheetsCheck(['alice', dir], deps);

    expect(code).toBe(0);
    expect(out).toContain('classified by you: 1 records keep the category and labels you set');
  });

  it('says so for an unknown user and checks nothing', async () => {
    const dir = await importedDir();
    const { err, deps } = io();

    expect(await runSheetsCheck(['ZZ-nobody', dir], deps)).toBe(1);
    expect(err).toEqual(['no user zz-nobody - nothing checked']);
  });

  it('prints the usage for a missing argument', async () => {
    const { err, deps } = io();

    expect(await runSheetsCheck(['alice'], deps)).toBe(1);
    expect(err).toEqual(['usage: npm run sheets:check -- <username> <extraction-dir>']);
  });
});
