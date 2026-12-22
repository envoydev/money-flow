import { access, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { aRecord, anExtraction, writeExtraction } from '../../test/extraction.ts';
import { createTestUser } from '../../test/users.ts';
import { migrate } from '../db/migrate.ts';
import { runSheetsImport } from './sheets-import.ts';

const pool = createTestPool();
const dirs: string[] = [];

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  await pool.query('TRUNCATE source_files RESTART IDENTITY CASCADE');
  await createTestUser(pool, 'alice');
});

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

afterAll(async () => {
  await pool.end();
});

async function dirFor(fixture = anExtraction()): Promise<string> {
  const dir = await writeExtraction(fixture);
  dirs.push(dir);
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

async function recordCount(): Promise<number> {
  const { rows } = await pool.query<{ count: number }>('SELECT count(*) AS count FROM records');
  return rows[0]?.count ?? -1;
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

const COUNTS = 'records 3, balances 1, flags 2, skipped cells 1, total mismatches 1 files';
const SETTLE =
  'cells to settle: 1, totals failing: 1, classifications kept: 0, lost: 0, paid bills kept: 0';

describe('sheets:import', () => {
  it('prints the usage line and exits 1 without a username and a folder', async () => {
    const run = io();

    expect(await runSheetsImport(['alice'], run.deps)).toBe(1);
    expect(run.err).toEqual([
      'usage: npm run sheets:import -- <username> <extraction-dir> [--dry-run]',
    ]);
  });

  it('says an unknown user gets nothing and exits 1', async () => {
    const run = io();

    expect(await runSheetsImport(['nobody', await dirFor()], run.deps)).toBe(1);
    expect(run.err).toEqual(['no user nobody - nothing loaded']);
    expect(await recordCount()).toBe(0);
  });

  it('prints only counts on a dry run and writes no report', async () => {
    const run = io();
    const dir = await dirFor();

    expect(await runSheetsImport(['alice', dir, '--dry-run'], run.deps)).toBe(0);
    expect(run.out).toEqual([COUNTS, SETTLE, 'dry run - nothing saved']);
    expect(await recordCount()).toBe(0);
    expect(await exists(join(dir, 'import-report.md'))).toBe(false);
  });

  it('loads, then writes the report of skipped cells and mismatched totals', async () => {
    const run = io();
    const dir = await dirFor();

    expect(await runSheetsImport(['alice', dir], run.deps)).toBe(0);
    expect(run.out).toEqual([COUNTS, SETTLE, `report written to ${join(dir, 'import-report.md')}`]);
    expect(await recordCount()).toBe(3);
    const report = await readFile(join(dir, 'import-report.md'), 'utf8');
    expect(report).toContain('| ZZ-2026/ZZ-april.xlsx | ZZ-sheet | H9 | text in an amount cell |');
    expect(report).toContain('| ZZ-2026/ZZ-april.xlsx | ZZ-sheet!D20 |');
  });

  it('warns on stderr when a classification or a payment is lost on a re-import', async () => {
    const dir = await dirFor();
    await runSheetsImport(['alice', dir], io().deps);
    await pool.query(
      `UPDATE records SET user_classified_at = now()
        WHERE source_cell_id = (SELECT id FROM source_cells WHERE extract_id = 'aaaaaaaaaaaaaaa1')`,
    );
    await pool.query(
      `UPDATE records SET direction = 'spend', paid_on = '2026-03-21'
        WHERE source_cell_id = (SELECT id FROM source_cells WHERE extract_id = 'aaaaaaaaaaaaaaa1')`,
    );
    const fixture = anExtraction();
    fixture.records = fixture.records.filter((r) => r.id !== 'aaaaaaaaaaaaaaa1');
    const run = io();

    expect(await runSheetsImport(['alice', await dirFor(fixture)], run.deps)).toBe(0);
    expect(run.out[1]).toBe(
      'cells to settle: 1, totals failing: 1, classifications kept: 0, lost: 1, paid bills kept: 0',
    );
    expect(run.err).toEqual([
      'warning: 1 classifications and 0 settled cells are gone from the sheets',
      'warning: 1 paid bills lost their mark, because their row changed or left the sheets',
    ]);
  });

  it('names the extract id of a bad amount, loads nothing and exits 1', async () => {
    const fixture = anExtraction();
    fixture.records[0] = aRecord({ amount: '1.234' });
    const run = io();

    expect(await runSheetsImport(['alice', await dirFor(fixture)], run.deps)).toBe(1);
    expect(run.err).toEqual([
      'bad extraction - records.jsonl aaaaaaaaaaaaaaa1: bad amount - nothing loaded',
    ]);
    expect(await recordCount()).toBe(0);
  });

  it('does not call a folder it cannot read a database error', async () => {
    const run = io();
    const file = join(await dirFor(), 'records.jsonl');

    expect(await runSheetsImport(['alice', file], run.deps)).toBe(1);
    expect(run.err).toEqual(['import failed: Error ENOTDIR - nothing loaded']);
  });

  it('prints a database error by code and constraint, never the row', async () => {
    const fixture = anExtraction();
    fixture.records[0] = aRecord({ category: ' ' });
    const run = io();

    expect(await runSheetsImport(['alice', await dirFor(fixture)], run.deps)).toBe(1);
    expect(run.err).toEqual(['database error 23514 on categories_name_check - nothing loaded']);
    expect(run.err.join('\n')).not.toContain('ZZ-');
    expect(await recordCount()).toBe(0);
  });
});
