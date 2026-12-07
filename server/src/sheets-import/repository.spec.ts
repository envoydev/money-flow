import { rm } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import {
  aRecord,
  anExtraction,
  writeExtraction,
  type FixtureExtraction,
} from '../../test/extraction.ts';
import { signIn } from '../../test/session.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { authPlugin } from '../auth/routes.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { recordsPlugin } from '../records/routes.ts';
import { totalsPlugin } from '../totals/routes.ts';
import { readExtraction, type Extraction } from './extraction.ts';
import { importSheets } from './repository.ts';

const pool = createTestPool();
let alice: TestUser;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  await pool.query('TRUNCATE source_files RESTART IDENTITY CASCADE');
  alice = await createTestUser(pool, 'alice');
  await createTestUser(pool, 'bob');
});

afterAll(async () => {
  await pool.end();
});

async function extractionOf(fixture: FixtureExtraction = anExtraction()): Promise<Extraction> {
  const dir = await writeExtraction(fixture);
  try {
    return await readExtraction(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function rowCounts(): Promise<Record<string, number>> {
  const tables = [
    'records',
    'balances',
    'record_flags',
    'record_tags',
    'categories',
    'tags',
    'source_files',
    'source_cells',
  ];
  const counts: Record<string, number> = {};
  for (const table of tables) {
    const { rows } = await pool.query<{ count: number }>(`SELECT count(*) AS count FROM ${table}`);
    counts[table] = rows[0]?.count ?? -1;
  }
  return counts;
}

const LOADED = {
  kind: 'loaded',
  counts: { records: 3, balances: 1, flags: 2, categories: 2, tags: 2 },
} as const;

async function addAppRecord(userId: number): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label)
     VALUES ($1, '2026-03-20', '2026-03-20', '2026-03-20', 4200, 'UAH', 'spend', 'typed in the app')
     RETURNING id`,
    [userId],
  );
  return rows[0]!.id;
}

describe('importSheets', () => {
  it('loads nothing and says so for an unknown username', async () => {
    const result = await importSheets(pool, 'nobody', await extractionOf(), { dryRun: false });

    expect(result).toEqual({ kind: 'no-user' });
    expect((await rowCounts())['source_files']).toBe(0);
  });

  it('loads records, balances, flags, categories, tags and source links for the user', async () => {
    const result = await importSheets(pool, 'alice', await extractionOf(), { dryRun: false });

    expect(result).toEqual(LOADED);
    expect(await rowCounts()).toEqual({
      records: 3,
      balances: 1,
      record_flags: 2,
      record_tags: 3,
      categories: 2,
      tags: 2,
      source_files: 2,
      source_cells: 4,
    });
    const { rows } = await pool.query<{ amount_minor: number; occurred_on: string | null }>(
      `SELECT r.amount_minor, r.occurred_on FROM records r
       JOIN source_cells c ON c.id = r.source_cell_id
       WHERE r.user_id = $1 ORDER BY c.extract_id`,
      [alice.id],
    );
    expect(rows).toEqual([
      { amount_minor: 1250, occurred_on: '2026-03-20' },
      { amount_minor: -300, occurred_on: null },
      { amount_minor: 100000, occurred_on: '2026-04-02' },
    ]);
  });

  it('loads two items of one cell as two records, each with its own tags', async () => {
    const fixture = anExtraction();
    const cell = { file: 'ZZ-2026/ZZ-march.xlsx', sheet: 'ZZ-sheet', range: 'B2:D2' };
    fixture.records[0] = aRecord({
      id: 'ccccccccccccccc1',
      tags: ['ZZ-daily'],
      source: { ...cell, item: 1 },
    });
    fixture.records.splice(
      1,
      0,
      aRecord({
        id: 'ccccccccccccccc2',
        amount: '7.5',
        tags: ['ZZ-daily', 'ZZ-gift'],
        source: { ...cell, item: 2 },
      }),
    );

    await importSheets(pool, 'alice', await extractionOf(fixture), { dryRun: false });

    const { rows } = await pool.query<{ item: number; amount_minor: number; tags: string[] }>(
      `SELECT c.item, r.amount_minor, array_agg(t.name ORDER BY t.name) AS tags
       FROM records r
       JOIN source_cells c ON c.id = r.source_cell_id
       JOIN record_tags rt ON rt.record_id = r.id
       JOIN tags t ON t.id = rt.tag_id
       WHERE r.user_id = $1 AND c.extract_id LIKE 'ccc%'
       GROUP BY c.item, r.amount_minor ORDER BY c.item`,
      [alice.id],
    );
    expect(rows).toEqual([
      { item: 1, amount_minor: 1250, tags: ['ZZ-daily'] },
      { item: 2, amount_minor: 750, tags: ['ZZ-daily', 'ZZ-gift'] },
    ]);
  });

  it('replaces only the imported rows on a second run and keeps app records', async () => {
    const appRecord = await addAppRecord(alice.id);
    await importSheets(pool, 'alice', await extractionOf(), { dryRun: false });
    const after = await rowCounts();

    const again = await importSheets(pool, 'alice', await extractionOf(), { dryRun: false });

    expect(again).toEqual(LOADED);
    expect(await rowCounts()).toEqual(after);
    const { rows } = await pool.query<{ label: string; amount_minor: number }>(
      'SELECT label, amount_minor FROM records WHERE id = $1',
      [appRecord],
    );
    expect(rows).toEqual([{ label: 'typed in the app', amount_minor: 4200 }]);
  });

  it('refuses sheets another user already imported and changes nothing', async () => {
    await importSheets(pool, 'bob', await extractionOf(), { dryRun: false });
    const before = await rowCounts();

    const result = await importSheets(pool, 'alice', await extractionOf(), { dryRun: false });

    expect(result).toEqual({ kind: 'claimed' });
    expect(await rowCounts()).toEqual(before);
  });

  it('leaves the database as it was when the load fails part-way', async () => {
    await importSheets(pool, 'alice', await extractionOf(), { dryRun: false });
    const before = await rowCounts();
    const fixture = anExtraction();
    fixture.balances[0] = { ...fixture.balances[0]!, currency: 'GBP' };

    await expect(
      importSheets(pool, 'alice', await extractionOf(fixture), { dryRun: false }),
    ).rejects.toThrow('currency');

    expect(await rowCounts()).toEqual(before);
  });

  it('counts a dry run and saves nothing', async () => {
    const result = await importSheets(pool, 'alice', await extractionOf(), { dryRun: true });

    expect(result).toEqual(LOADED);
    const counts = await rowCounts();
    expect([counts['records'], counts['balances'], counts['source_files']]).toEqual([0, 0, 0]);
  });
});

describe('an imported record with no day', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = createBaseApp();
    await app.register(authPlugin, { pool });
    await app.register(recordsPlugin, { pool });
    await app.register(totalsPlugin, { pool });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('is listed in its sheet month and counted in the month and year totals', async () => {
    const fixture = anExtraction();
    fixture.records = [fixture.records[1]!];
    fixture.unknowns = [];
    await importSheets(pool, 'alice', await extractionOf(fixture), { dryRun: false });
    const asAlice = await signIn(app, alice);

    const list = await app.inject({
      method: 'GET',
      url: '/api/records?month=2026-03',
      cookies: asAlice.cookies,
    });
    const totals = await app.inject({
      method: 'GET',
      url: '/api/totals?year=2026',
      cookies: asAlice.cookies,
    });

    expect(list.json().items).toMatchObject([
      { occurredOn: null, periodStart: '2026-03-16', periodEnd: '2026-04-15', amountMinor: -300 },
    ]);
    const spend = [{ currency: 'UAH', incomeMinor: 0, spendMinor: -300 }];
    expect(totals.json()).toEqual({
      year: 2026,
      months: [{ month: '2026-03', totals: spend }],
      totals: spend,
    });
  });
});
