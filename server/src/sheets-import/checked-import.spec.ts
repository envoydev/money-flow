import { rm } from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import {
  aRecord,
  anExtraction,
  type FixtureExtraction,
  writeExtraction,
} from '../../test/extraction.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { differingParts, fingerprint } from '../data-fingerprint/fingerprint.ts';
import { migrate } from '../db/migrate.ts';
import { changeRecord } from '../records/repository.ts';
import { importChecked } from './checked-import.ts';
import { readExtraction } from './extraction.ts';

const pool = createTestPool();
const NO_FLAGS = { dryRun: false, acceptLost: false, keepBoth: false };
const ALL_FLAGS = { dryRun: false, acceptLost: true, keepBoth: true };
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
  await pool.query('DROP TRIGGER IF EXISTS zz_wrong_amount ON records');
  await pool.query('DROP FUNCTION IF EXISTS zz_wrong_amount');
});

afterAll(async () => {
  await pool.end();
});

async function run(fixture: FixtureExtraction = anExtraction(), options = NO_FLAGS) {
  const dir = await writeExtraction(fixture);
  try {
    return await importChecked(pool, 'alice', await readExtraction(dir), options);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function recordId(extractId: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `SELECT r.id FROM records r JOIN source_cells c ON c.id = r.source_cell_id
      WHERE c.extract_id = $1`,
    [extractId],
  );
  return rows[0]!.id;
}

describe('importChecked', () => {
  it('loads a first import that passes the check', async () => {
    expect(await run()).toMatchObject({ kind: 'loaded', counts: { records: 3 } });
  });

  it('loads a saving into a savings category, and saves nothing when its name makes no saving', async () => {
    const saving = (category: string): FixtureExtraction => ({
      ...anExtraction(),
      records: [aRecord({ category, tags: ['savings'] })],
      unknowns: [],
    });

    expect(await run(saving('saving-ZZ-bank'))).toMatchObject({
      kind: 'stopped',
      report: { differences: [{ field: 'category kind' }] },
    });
    const { rows } = await pool.query('SELECT 1 FROM records');
    expect(rows).toEqual([]);
    expect(await run(saving('savings:ZZ-bank'))).toMatchObject({ kind: 'loaded' });
  });

  it('says so for an unknown user', async () => {
    await truncateUsers(pool);

    expect(await run()).toEqual({ kind: 'no-user' });
  });

  it.each([
    ['no flag', NO_FLAGS],
    ['both flags', ALL_FLAGS],
  ])('keeps the earlier import when a loaded amount is wrong, with %s', async (_what, options) => {
    await run();
    const before = await fingerprint(pool);
    await pool.query(
      `CREATE FUNCTION zz_wrong_amount() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN NEW.amount_minor := NEW.amount_minor + 1; RETURN NEW; END $$`,
    );
    await pool.query(
      `CREATE TRIGGER zz_wrong_amount BEFORE INSERT ON records
       FOR EACH ROW WHEN (NEW.label = 'ZZ-coffee') EXECUTE FUNCTION zz_wrong_amount()`,
    );

    const result = await run(anExtraction(), options);

    expect(result).toMatchObject({ kind: 'stopped', report: { passed: false } });
    expect(differingParts(before, await fingerprint(pool))).toEqual([]);
  });

  it('stops on a lost mark, and loads when the loss is accepted', async () => {
    await run();
    const marked = await recordId('aaaaaaaaaaaaaaa1');
    await changeRecord(pool, alice.id, marked, { category: 'ZZ-mine', labels: [] });
    const before = await fingerprint(pool);
    const fixture = anExtraction();
    fixture.records[0] = aRecord({ amount: '13' });

    const stopped = await run(fixture, { ...NO_FLAGS, keepBoth: true });

    expect(stopped).toMatchObject({
      kind: 'stopped',
      counts: { lostMarks: [marked] },
      report: { passed: true },
    });
    expect(differingParts(before, await fingerprint(pool))).toEqual([]);
    expect(await run(fixture, { ...NO_FLAGS, acceptLost: true })).toMatchObject({
      kind: 'loaded',
      counts: { lostMarks: [marked] },
    });
  });

  it('stops on a purchase that may count twice, and once told to keeps both for good', async () => {
    await run();
    await pool.query(
      `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency,
                            direction, unsettled_cell_id)
       SELECT user_id, '2026-03-20', '2026-03-16', '2026-04-15', 700, 'UAH', 'spend', id
         FROM unsettled_cells WHERE cell_range = 'H9'`,
    );
    const before = await fingerprint(pool);
    const fixture = anExtraction();
    fixture.unknowns = fixture.unknowns.filter((unknown) => unknown.record_id !== undefined);
    fixture.records.push(
      aRecord({
        id: 'ccccccccccccccc1',
        amount: '7',
        source: { file: 'ZZ-2026/ZZ-april.xlsx', sheet: 'ZZ-sheet', range: 'G9:I9' },
      }),
    );

    expect(await run(fixture, { ...NO_FLAGS, acceptLost: true })).toMatchObject({
      kind: 'stopped',
      counts: { doubled: [{ range: 'G9:I9' }] },
    });
    expect(differingParts(before, await fingerprint(pool))).toEqual([]);

    expect(await run(fixture, { ...NO_FLAGS, keepBoth: true })).toMatchObject({ kind: 'loaded' });
    expect(await run(fixture)).toMatchObject({ kind: 'loaded', counts: { doubled: [] } });
    const { rows } = await pool.query('SELECT count(*) AS count FROM records');
    expect(rows).toEqual([{ count: 5 }]);
  });
});
