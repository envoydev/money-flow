import { access, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { aPaidFrom, aRecord, anExtraction, CARD, writeExtraction } from '../../test/extraction.ts';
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
const MARKS = 'marks moved: 0, lost: 0, bills paid in the sheet: 0';
const TEXTS = 'texts translated by known words 0, no translation yet 0';
const NO_ACCOUNTS = 'paid-from.json is missing, no account is given';

async function mark(extractId: string, change: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `UPDATE records SET ${change}
      WHERE source_cell_id = (SELECT id FROM source_cells WHERE extract_id = $1) RETURNING id`,
    [extractId],
  );
  return rows[0]!.id;
}

describe('sheets:import', () => {
  it('prints the usage line and exits 1 without a username and a folder', async () => {
    const run = io();

    expect(await runSheetsImport(['alice'], run.deps)).toBe(1);
    expect(run.err).toEqual([
      'usage: npm run sheets:import -- <username> <extraction-dir> [--dry-run] [--accept-lost] [--keep-both]',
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
    expect(run.out).toEqual([COUNTS, SETTLE, MARKS, TEXTS, NO_ACCOUNTS, 'dry run - nothing saved']);
    expect(await recordCount()).toBe(0);
    expect(await exists(join(dir, 'import-report.md'))).toBe(false);
  });

  it('loads, then writes the report of skipped cells and mismatched totals', async () => {
    const run = io();
    const dir = await dirFor();

    expect(await runSheetsImport(['alice', dir], run.deps)).toBe(0);
    expect(run.out).toEqual([
      COUNTS,
      SETTLE,
      MARKS,
      TEXTS,
      NO_ACCOUNTS,
      `report written to ${join(dir, 'import-report.md')}`,
    ]);
    expect(run.err).toEqual([]);
    expect(await recordCount()).toBe(3);
    const report = await readFile(join(dir, 'import-report.md'), 'utf8');
    expect(report).toContain('| ZZ-2026/ZZ-april.xlsx | ZZ-sheet | H9 | text in an amount cell |');
    expect(report).toContain('| ZZ-2026/ZZ-april.xlsx | ZZ-sheet!D20 |');
  });

  it('says how many spends each kind of account paid, and which accounts it found by name', async () => {
    const run = io();
    const fixture = anExtraction();
    fixture.paidFrom = aPaidFrom(fixture.records, { aaaaaaaaaaaaaaa1: ['zz-card-980', 'bank'] });
    fixture.paidFrom.accounts[0] = {
      ...CARD,
      balance: { currency: 'UAH', amountMinor: 77700, asOf: '2026-03-20' },
    };
    await pool.query(
      `INSERT INTO storages (user_id, name, kind) SELECT id, 'zz-card', 'bank_account' FROM users`,
    );

    expect(await runSheetsImport(['alice', await dirFor(fixture), '--dry-run'], run.deps)).toBe(0);

    expect(run.out).toContain(
      'paid from: bank 1, probably 1, chosen by you 0, saving 0, no account 0',
    );
    expect(run.out).toContain('accounts matched by name: 1');
    expect(run.out).toContain('balances from the banks: 1 set, 0 kept');
    expect(run.out.join()).not.toContain('777');
    expect(run.out).not.toContain(NO_ACCOUNTS);
  });

  it('prints the usage line for a flag it does not know', async () => {
    const run = io();

    expect(await runSheetsImport(['alice', await dirFor(), '--force'], run.deps)).toBe(1);
    expect(run.err.join()).toContain('usage: ');
    expect(await recordCount()).toBe(0);
  });

  describe('when a marked record left the sheets', () => {
    let marked: number;
    let dir: string;

    beforeEach(async () => {
      await runSheetsImport(['alice', await dirFor()], io().deps);
      marked = await mark(
        'aaaaaaaaaaaaaaa1',
        `user_classified_at = now(), direction = 'spend', paid_on = '2026-03-21'`,
      );
      const fixture = anExtraction();
      fixture.records = fixture.records.filter((r) => r.id !== 'aaaaaaaaaaaaaaa1');
      dir = await dirFor(fixture);
    });

    const lines = [
      'records 2, balances 1, flags 2, skipped cells 1, total mismatches 1 files',
      'cells to settle: 1, totals failing: 1, classifications kept: 0, lost: 1, paid bills kept: 0',
      'marks moved: 0, lost: 1, bills paid in the sheet: 0',
      TEXTS,
      NO_ACCOUNTS,
    ];

    it.each([{ flags: [] }, { flags: ['--dry-run'] }])(
      'stops with $flags, names the record and the flag, and saves nothing',
      async ({ flags }) => {
        const run = io();

        expect(await runSheetsImport(['alice', dir, ...flags], run.deps)).toBe(1);

        expect(run.out).toEqual(lines);
        expect(run.err).toEqual([
          `stopped: 1 records would lose their marks: ${marked} - ` +
            'look at them, then load with --accept-lost',
          'nothing saved',
        ]);
        expect(await recordCount()).toBe(3);
        expect(await exists(join(dir, 'import-report.md'))).toBe(false);
      },
    );

    it('loads with --accept-lost and says how many marks went', async () => {
      const run = io();

      expect(await runSheetsImport(['alice', dir, '--accept-lost'], run.deps)).toBe(0);

      expect(run.out.slice(0, lines.length)).toEqual(lines);
      expect(run.err).toEqual(['warning: 1 records lost their marks']);
      expect(await recordCount()).toBe(2);
    });

    it('rehearses --accept-lost with --dry-run and saves nothing', async () => {
      const run = io();

      expect(await runSheetsImport(['alice', dir, '--accept-lost', '--dry-run'], run.deps)).toBe(0);

      expect(run.out).toEqual([...lines, 'dry run - nothing saved']);
      expect(await recordCount()).toBe(3);
    });
  });

  it('stops on a record that may count twice, and names what to do', async () => {
    await runSheetsImport(['alice', await dirFor()], io().deps);
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency,
                            direction, unsettled_cell_id)
       SELECT user_id, '2026-03-20', '2026-03-16', '2026-04-15', 700, 'UAH', 'spend', id
         FROM unsettled_cells WHERE cell_range = 'H9' RETURNING id`,
    );
    const fixture = anExtraction();
    fixture.unknowns = fixture.unknowns.filter((u) => u.record_id !== undefined);
    fixture.records.push(
      aRecord({
        id: 'ccccccccccccccc1',
        amount: '7',
        source: { file: 'ZZ-2026/ZZ-april.xlsx', sheet: 'ZZ-sheet', range: 'G9:I9' },
      }),
    );
    const dir = await dirFor(fixture);
    const run = io();

    expect(await runSheetsImport(['alice', dir], run.deps)).toBe(1);

    expect(run.err).toEqual([
      'warning: 1 settled cells are gone from the sheets',
      `stopped: 1 records you added may count twice: ${rows[0]!.id} (cell G9:I9) - if it is the ` +
        'same purchase, delete the record you added and load again; --keep-both keeps both',
      'nothing saved',
    ]);
    expect(await recordCount()).toBe(4);
    expect(await runSheetsImport(['alice', dir, '--keep-both'], io().deps)).toBe(0);
    expect(await recordCount()).toBe(5);
  });

  it('loads a bill that the sheet now calls paid, and names the record to look at', async () => {
    const fixture = anExtraction();
    fixture.records[0] = aRecord({ direction: 'planned' });
    await runSheetsImport(['alice', await dirFor(fixture)], io().deps);
    const paid = await mark('aaaaaaaaaaaaaaa1', `direction = 'spend', paid_on = '2026-03-21'`);
    const dir = await dirFor();
    const named = (id: number) =>
      `warning: 1 bills are paid in the sheet, your account and day are dropped: ${id}`;

    const rehearsal = io();
    expect(await runSheetsImport(['alice', dir, '--dry-run'], rehearsal.deps)).toBe(0);
    expect(rehearsal.err).toEqual([named(paid)]);

    const run = io();
    expect(await runSheetsImport(['alice', dir], run.deps)).toBe(0);
    const { rows } = await pool.query<{ id: number }>(
      `SELECT r.id FROM records r JOIN source_cells c ON c.id = r.source_cell_id
        WHERE c.extract_id = 'aaaaaaaaaaaaaaa1'`,
    );
    expect(run.err).toEqual([named(rows[0]!.id)]);
    expect(run.out[2]).toBe('marks moved: 0, lost: 0, bills paid in the sheet: 1');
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
