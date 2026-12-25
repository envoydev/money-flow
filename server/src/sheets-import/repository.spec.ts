import { rm } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import {
  aRecord,
  anExtraction,
  writeExtraction,
  type FixtureExtraction,
  type FixtureRecord,
} from '../../test/extraction.ts';
import { signIn } from '../../test/session.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { authPlugin } from '../auth/routes.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { payBill } from '../bills/repository.ts';
import { changeRecord } from '../records/repository.ts';
import { recordsPlugin } from '../records/routes.ts';
import { listSavings } from '../savings/repository.ts';
import { totalsPlugin } from '../totals/routes.ts';
import { compareImport, readExponents, readImported } from './check.ts';
import { readExtraction, type Extraction } from './extraction.ts';
import { differingParts, fingerprint } from '../data-fingerprint/fingerprint.ts';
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
  counts: {
    records: 3,
    balances: 1,
    flags: 2,
    categories: 2,
    tags: 2,
    cellsToSettle: 1,
    totalsFailing: 1,
    classificationsKept: 0,
    classificationsLost: 0,
    settledCellsGone: 0,
    settledCellsReopened: 0,
    paidBillsKept: 0,
    marksMoved: 0,
    lostMarks: [],
    billsPaidInSheet: [],
    doubled: [],
    textsTranslated: 0,
    textsUntranslated: 0,
    paidFrom: { bank: 0, guess: 0, chosen: 0, saving: 0, none: 2 },
    accountsMatchedByName: 0,
    bankBalances: { set: 0, kept: 0 },
  },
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
  it('imports two spellings of a tag into one tag', async () => {
    const fixture = anExtraction();
    fixture.records[0] = aRecord({ tags: ['ZZ-Inv'] });
    fixture.records[2] = { ...fixture.records[2]!, tags: ['zz-inv'] };

    await importSheets(pool, 'alice', await extractionOf(fixture), { dryRun: false });

    const tags = await pool.query<{ name: string }>('SELECT name FROM tags ORDER BY name');
    expect(tags.rows.map((row) => row.name)).toEqual(['ZZ-Inv']);
    const links = await pool.query('SELECT 1 FROM record_tags');
    expect(links.rowCount).toBe(2);
  });

  it('spells a label named like its category as the new sheets do, not as the old import mark', async () => {
    const before = anExtraction();
    before.records[0] = aRecord({ category: 'personal', tags: ['personal'] });
    await load(before);
    const after = anExtraction();
    after.records[0] = aRecord({ category: 'personal', tags: ['Personal'] });

    await load(after);

    expect(await recordOf('aaaaaaaaaaaaaaa1')).toMatchObject({ labels: ['Personal'] });
  });

  it('drops the mark of an older import that no record carries, and keeps your own unused label', async () => {
    const before = anExtraction();
    before.records[0] = aRecord({ category: 'daily', tags: ['daily'] });
    await load(before);
    await pool.query("INSERT INTO tags (user_id, name) VALUES ($1, 'ZZ-unused')", [alice.id]);
    const after = anExtraction();
    after.records[0] = aRecord({ category: 'daily', tags: ['Everyday'] });

    await load(after);

    const tags = await pool.query<{ name: string }>('SELECT name FROM tags');
    const names = tags.rows.map((row) => row.name);
    expect(names).not.toContain('daily');
    expect(names).toEqual(expect.arrayContaining(['Everyday', 'ZZ-unused']));
  });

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

    const paidFrom = { ...LOADED.counts.paidFrom, none: 3 };
    expect(again).toEqual({ ...LOADED, counts: { ...LOADED.counts, paidFrom } });
    expect(await rowCounts()).toEqual(after);
    const { rows } = await pool.query<{ label: string; amount_minor: number }>(
      'SELECT label, amount_minor FROM records WHERE id = $1',
      [appRecord],
    );
    expect(rows).toEqual([{ label: 'typed in the app', amount_minor: 4200 }]);
  });

  it('keeps the Ukrainian names of categories and labels on a second run', async () => {
    await load();
    await pool.query(`UPDATE categories SET name_uk = 'ЗЗ-к' || id`);
    await pool.query(`UPDATE tags SET name_uk = 'ЗЗ-м' || id`);
    const names = () =>
      pool.query(`SELECT 'category' AS kind, name, name_uk FROM categories
                  UNION ALL SELECT 'label', name, name_uk FROM tags ORDER BY kind, name`);
    const before = (await names()).rows;
    expect(before.length).toBeGreaterThan(1);

    await load();

    expect((await names()).rows).toEqual(before);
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

describe('the Ukrainian texts of an import', () => {
  const withNote = (label: string) => {
    const fixture = anExtraction();
    fixture.records[0]!.label = label;
    return extractionOf(fixture);
  };
  const texts = async () =>
    (await pool.query('SELECT original, uk FROM text_translations ORDER BY original')).rows;

  beforeEach(async () => {
    await importSheets(pool, 'alice', await withNote('ЗЗ-хлеб 2'), { dryRun: false });
    await pool.query(
      `INSERT INTO text_translations (user_id, original, uk)
       SELECT id, 'ЗЗ-хлеб 2', 'ЗЗ-хліб 2' FROM users WHERE username = 'alice'`,
    );
  });

  it('translates a known wording with a new number and keeps the known texts', async () => {
    const result = await importSheets(pool, 'alice', await withNote('ЗЗ-хлеб 5'), {
      dryRun: false,
    });

    expect(result).toMatchObject({ counts: { textsTranslated: 1, textsUntranslated: 0 } });
    expect(await texts()).toEqual([
      { original: 'ЗЗ-хлеб 2', uk: 'ЗЗ-хліб 2' },
      { original: 'ЗЗ-хлеб 5', uk: 'ЗЗ-хліб 5' },
    ]);
  });

  it('counts the same in a dry run and saves no text', async () => {
    const result = await importSheets(pool, 'alice', await withNote('ЗЗ-хлеб 5'), {
      dryRun: true,
    });

    expect(result).toMatchObject({ counts: { textsTranslated: 1, textsUntranslated: 0 } });
    expect(await texts()).toHaveLength(1);
  });

  it('counts a new wording as one with no translation yet', async () => {
    const result = await importSheets(pool, 'alice', await withNote('ЗЗ-сыр'), { dryRun: false });

    expect(result).toMatchObject({ counts: { textsTranslated: 0, textsUntranslated: 1 } });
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

  it('is listed in its sheet period and counted in the month and year totals', async () => {
    const fixture = anExtraction();
    fixture.records = [fixture.records[1]!];
    fixture.unknowns = [];
    await importSheets(pool, 'alice', await extractionOf(fixture), { dryRun: false });
    const asAlice = await signIn(app, alice);

    const list = await app.inject({
      method: 'GET',
      url: '/api/records?period=2026-03-16',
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

const FILE_B = 'ZZ-2026/ZZ-april.xlsx';

function withSecondCell(fixture: FixtureExtraction = anExtraction()): FixtureExtraction {
  fixture.unknowns.push({
    source: { file: FILE_B, sheet: 'ZZ-sheet', range: 'H10' },
    seen: 'ZZ-seen',
    unclear: 'ZZ-question',
  });
  return fixture;
}

async function load(fixture: FixtureExtraction = anExtraction()) {
  const result = await importSheets(pool, 'alice', await extractionOf(fixture), { dryRun: false });
  if (result.kind !== 'loaded') throw new Error(`import answered ${result.kind}`);
  return result.counts;
}

async function recordOf(extractId: string) {
  const { rows } = await pool.query<{
    id: number;
    category: string | null;
    labels: string[];
    classified: boolean;
    counted: boolean;
    came_back: boolean;
  }>(
    `SELECT r.id, c.name AS category, r.user_classified_at IS NOT NULL AS classified, r.counted, r.came_back,
            ARRAY(SELECT t.name FROM record_tags AS rt JOIN tags AS t ON t.id = rt.tag_id
                   WHERE rt.record_id = r.id ORDER BY t.name) AS labels
       FROM records AS r
       JOIN source_cells AS sc ON sc.id = r.source_cell_id
       LEFT JOIN categories AS c ON c.id = r.category_id
      WHERE sc.extract_id = $1`,
    [extractId],
  );
  return rows[0];
}

async function paymentOf(extractId: string) {
  const { rows } = await pool.query<{
    direction: string;
    paid_on: string | null;
    storage_id: number | null;
  }>(
    `SELECT r.direction, r.paid_on, r.storage_id FROM records AS r
       JOIN source_cells AS sc ON sc.id = r.source_cell_id
      WHERE sc.extract_id = $1`,
    [extractId],
  );
  return rows[0];
}

async function cells() {
  const { rows } = await pool.query<{
    id: number;
    cell_range: string;
    question: string;
    period_start: string | null;
    period_end: string | null;
    dismissed: boolean;
  }>(
    `SELECT id, cell_range, question, period_start, period_end, dismissed_at IS NOT NULL AS dismissed
       FROM unsettled_cells WHERE user_id = $1 ORDER BY cell_range`,
    [alice.id],
  );
  return rows;
}

describe('the workbook verdicts and the cells to settle', () => {
  it('loads every total and every skipped cell with its file period', async () => {
    const counts = await load(withSecondCell());

    expect(counts).toMatchObject({ cellsToSettle: 2, totalsFailing: 1 });
    const totals = await pool.query<{ file: string; cell: string; status: string }>(
      'SELECT file, cell, status FROM sheet_totals WHERE user_id = $1 ORDER BY cell',
      [alice.id],
    );
    expect(totals.rows).toEqual([
      { file: 'ZZ-2026/ZZ-march.xlsx', cell: 'B30', status: 'pass' },
      { file: FILE_B, cell: 'D20', status: 'fail' },
      { file: FILE_B, cell: 'E20', status: 'unverifiable' },
    ]);
    expect(await cells()).toEqual([
      {
        id: expect.any(Number),
        cell_range: 'H10',
        question: 'ZZ-question',
        period_start: '2026-03-16',
        period_end: '2026-04-15',
        dismissed: false,
      },
      {
        id: expect.any(Number),
        cell_range: 'H9',
        question: 'not a number, so no record was made',
        period_start: '2026-03-16',
        period_end: '2026-04-15',
        dismissed: false,
      },
    ]);
  });

  it('keeps a classified record and a dismissed cell across a second import', async () => {
    await load(withSecondCell());
    const record = await recordOf('aaaaaaaaaaaaaaa1');
    await changeRecord(pool, alice.id, record!.id, {
      category: 'ZZ-mine',
      labels: ['ZZ-label'],
    });
    const [first] = await cells();
    await pool.query('UPDATE unsettled_cells SET dismissed_at = now() WHERE id = $1', [first!.id]);

    const counts = await load(withSecondCell());

    expect(counts).toMatchObject({
      classificationsKept: 1,
      classificationsLost: 0,
      cellsToSettle: 1,
    });
    expect(await recordOf('aaaaaaaaaaaaaaa1')).toMatchObject({
      category: 'ZZ-mine',
      labels: ['ZZ-label'],
      classified: true,
    });
    expect((await cells())[0]).toMatchObject({ id: first!.id, dismissed: true });
  });

  it('leaves a record the sheet does not count out of the totals, and counts its neighbour', async () => {
    const fixture = anExtraction();
    fixture.records[0] = aRecord({ tags: ['ZZ-daily', 'not_counted'] });

    await load(fixture);

    expect(await recordOf('aaaaaaaaaaaaaaa1')).toMatchObject({ counted: false });
    expect(await recordOf('aaaaaaaaaaaaaaa2')).toMatchObject({ counted: true });
  });

  it('keeps the counted mark you set, either way, across a second import', async () => {
    const fixture = anExtraction();
    fixture.records[0] = aRecord({ tags: ['not_counted'] });
    await load(fixture);
    const [left, taken] = [await recordOf('aaaaaaaaaaaaaaa1'), await recordOf('aaaaaaaaaaaaaaa2')];
    const same = { category: 'ZZ-food', labels: [] };
    await changeRecord(pool, alice.id, left!.id, { ...same, counted: true });
    await changeRecord(pool, alice.id, taken!.id, { ...same, counted: false });

    await load(fixture);

    expect(await recordOf('aaaaaaaaaaaaaaa1')).toMatchObject({ counted: true });
    expect(await recordOf('aaaaaaaaaaaaaaa2')).toMatchObject({ counted: false });
  });

  it('keeps the mark for money that came back across a second import', async () => {
    const fixture = anExtraction();
    await load(fixture);
    const record = await recordOf('aaaaaaaaaaaaaaa1');
    await changeRecord(pool, alice.id, record!.id, {
      category: 'ZZ-food',
      labels: [],
      cameBack: true,
    });

    await load(fixture);

    const kept = await recordOf('aaaaaaaaaaaaaaa1');
    expect(kept!.id).not.toBe(record!.id);
    expect(kept).toMatchObject({ counted: false, came_back: true });
  });

  it('keeps a bill you marked as paid, with its account, while the sheet still plans it', async () => {
    const fixture = anExtraction();
    fixture.records[0] = aRecord({ direction: 'planned' });
    await load(fixture);
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO storages (user_id, name, kind) VALUES ($1, 'ZZ-bank', 'bank_account') RETURNING id`,
      [alice.id],
    );
    const storageId = rows[0]!.id;
    const bill = await recordOf('aaaaaaaaaaaaaaa1');
    await payBill(pool, alice.id, bill!.id, { paidOn: '2026-03-21', storageId, saving: null });

    expect(await load(fixture)).toMatchObject({ paidBillsKept: 1, lostMarks: [] });

    expect(await paymentOf('aaaaaaaaaaaaaaa1')).toEqual({
      direction: 'spend',
      paid_on: '2026-03-21',
      storage_id: storageId,
    });
    const client = await pool.connect();
    const report = compareImport(
      await extractionOf(fixture),
      await readImported(client, alice.id),
      await readExponents(client),
    );
    client.release();
    expect(report.differences).toEqual([]);
    expect(report.paidByYou).toBe(1);

    fixture.records[0] = aRecord({ direction: 'spend' });
    const paid = await recordOf('aaaaaaaaaaaaaaa1');
    const counts = await load(fixture);
    const spent = await recordOf('aaaaaaaaaaaaaaa1');
    expect(counts).toMatchObject({
      paidBillsKept: 0,
      lostMarks: [],
      billsPaidInSheet: [{ was: paid!.id, is: spent!.id }],
    });
    expect(await paymentOf('aaaaaaaaaaaaaaa1')).toEqual({
      direction: 'spend',
      paid_on: null,
      storage_id: null,
    });
  });

  it('does not report a bill you only labelled as one you had paid', async () => {
    const fixture = anExtraction();
    fixture.records[0] = aRecord({ direction: 'planned' });
    await load(fixture);
    const bill = await recordOf('aaaaaaaaaaaaaaa1');
    await changeRecord(pool, alice.id, bill!.id, { category: 'ZZ-mine', labels: [] });
    fixture.records[0] = aRecord({ direction: 'spend' });

    expect(await load(fixture)).toMatchObject({ classificationsKept: 1, billsPaidInSheet: [] });
  });

  describe('a spend that a saving paid', () => {
    const SAVING = 'savings:ЗЗ-Car';
    const PAID = { paidOn: '2026-03-21', storageId: null, saving: SAVING };

    /** The saving of a sheet record, and what is left of the saving. */
    async function savingOf(extractId: string) {
      const { rows } = await pool.query<{ saving: string | null }>(
        `SELECT c.name AS saving FROM records AS r
           JOIN source_cells AS sc ON sc.id = r.source_cell_id
           LEFT JOIN categories AS c ON c.id = r.saving_id
          WHERE sc.extract_id = $1`,
        [extractId],
      );
      const lines = await listSavings(pool, alice.id, aRecord().period_start);
      return {
        saving: rows[0]?.saving,
        left: lines.find((l) => l.category === SAVING)?.savedMinor,
      };
    }

    async function loadPaidBill(): Promise<FixtureExtraction> {
      const fixture = anExtraction();
      fixture.records[0] = aRecord({ direction: 'planned', amount: '30.00' });
      await load(fixture);
      await pool.query('INSERT INTO categories (user_id, name) VALUES ($1, $2)', [
        alice.id,
        SAVING,
      ]);
      const bill = await recordOf('aaaaaaaaaaaaaaa1');
      expect((await payBill(pool, alice.id, bill!.id, PAID)).kind).toBe('done');
      return fixture;
    }

    it('keeps the saving of a sheet spend after the user gives it another category and imports again', async () => {
      const fixture = anExtraction();
      fixture.records[0] = aRecord({ category: SAVING, amount: '30.00' });
      await load(fixture);
      expect(await savingOf('aaaaaaaaaaaaaaa1')).toEqual({ saving: SAVING, left: -3000 });

      const spend = await recordOf('aaaaaaaaaaaaaaa1');
      await changeRecord(pool, alice.id, spend!.id, { category: 'ZZ-party', labels: [] });
      expect(await savingOf('aaaaaaaaaaaaaaa1')).toEqual({ saving: SAVING, left: -3000 });
      await load(fixture);

      expect(await recordOf('aaaaaaaaaaaaaaa1')).toMatchObject({ category: 'ZZ-party' });
      expect(await savingOf('aaaaaaaaaaaaaaa1')).toEqual({ saving: SAVING, left: -3000 });
    });

    it.each(['transfer', 'carry_over'])(
      'names no saving on a %s of a saving',
      async (direction) => {
        const fixture = anExtraction();
        fixture.records[0] = aRecord({ category: SAVING, direction, amount: '30.00' });

        await load(fixture);

        expect(await savingOf('aaaaaaaaaaaaaaa1')).toEqual({ saving: null, left: 3000 });
      },
    );

    it('keeps the saving that paid a sheet bill the sheet still plans', async () => {
      const fixture = await loadPaidBill();

      expect(await load(fixture)).toMatchObject({ paidBillsKept: 1, lostMarks: [] });

      expect(await paymentOf('aaaaaaaaaaaaaaa1')).toMatchObject({ paid_on: '2026-03-21' });
      expect(await savingOf('aaaaaaaaaaaaaaa1')).toEqual({ saving: SAVING, left: -3000 });
    });

    it('keeps that saving when the sheet says spent, and at the import after that', async () => {
      const fixture = await loadPaidBill();
      fixture.records[0] = aRecord({ direction: 'spend', amount: '30.00' });

      expect(await load(fixture)).toMatchObject({ paidBillsKept: 0, lostMarks: [] });
      expect(await savingOf('aaaaaaaaaaaaaaa1')).toEqual({ saving: SAVING, left: -3000 });
      expect(await load(fixture)).toMatchObject({ paidBillsKept: 0, lostMarks: [] });

      expect(await paymentOf('aaaaaaaaaaaaaaa1')).toEqual({
        direction: 'spend',
        paid_on: null,
        storage_id: null,
      });
      expect(await savingOf('aaaaaaaaaaaaaaa1')).toEqual({ saving: SAVING, left: -3000 });
    });

    it('counts a saving as lost when the sheet no longer has its record', async () => {
      const fixture = await loadPaidBill();
      fixture.records[0] = aRecord({ direction: 'spend', amount: '30.00' });
      await load(fixture);
      const spend = await recordOf('aaaaaaaaaaaaaaa1');
      fixture.records[0] = aRecord({ direction: 'spend', amount: '31.00' });

      expect(await load(fixture)).toMatchObject({ lostMarks: [spend!.id] });
      expect(await savingOf('aaaaaaaaaaaaaaa1')).toEqual({ saving: null, left: 0 });
    });
  });

  it('changes nothing but its own row ids when the same sheets come again', async () => {
    await addAppRecord(alice.id);
    await load();
    const record = await recordOf('aaaaaaaaaaaaaaa1');
    await changeRecord(pool, alice.id, record!.id, { category: 'ZZ-mine', labels: ['ZZ-own'] });
    const before = await fingerprint(pool);

    await load();

    expect(differingParts(before, await fingerprint(pool)).toSorted()).toEqual([
      'record flags',
      'record labels',
      'records',
      'workbook balances',
    ]);
  });

  it('counts a classification whose record left the sheets as lost', async () => {
    await load();
    const record = await recordOf('aaaaaaaaaaaaaaa1');
    await changeRecord(pool, alice.id, record!.id, { category: 'ZZ-mine', labels: [] });
    const fixture = anExtraction();
    fixture.records = fixture.records.filter((r) => r.id !== 'aaaaaaaaaaaaaaa1');

    expect(await load(fixture)).toMatchObject({
      classificationsKept: 0,
      classificationsLost: 1,
      lostMarks: [record!.id],
    });
  });

  it('drops an open cell gone from the sheets and keeps a settled one, counted', async () => {
    await load(withSecondCell());
    const [h10] = await cells();
    await pool.query('UPDATE unsettled_cells SET dismissed_at = now() WHERE id = $1', [h10!.id]);
    const fixture = anExtraction();
    fixture.unknowns = fixture.unknowns.filter((u) => u.record_id !== undefined);

    const counts = await load(fixture);

    expect(counts).toMatchObject({ settledCellsGone: 1, cellsToSettle: 0 });
    expect((await cells()).map((c) => c.cell_range)).toEqual(['H10']);
  });

  it('moves a dismissed cell with its row, so the cell now at its address is asked about', async () => {
    const at = (...ranges: string[]) => ({
      ...anExtraction(),
      unknowns: ranges.map((range) => ({
        source: { file: FILE_B, sheet: 'ZZ-sheet', range },
        seen: 'ZZ-seen',
        unclear: 'ZZ-question',
      })),
    });
    await load(at('H5', 'H6'));
    const [first, second] = await cells();
    await pool.query('UPDATE unsettled_cells SET dismissed_at = now() WHERE id = $1', [second!.id]);

    expect(await load(at('H6', 'H7'))).toMatchObject({ cellsToSettle: 1, settledCellsReopened: 0 });

    expect(await cells()).toMatchObject([
      { id: first!.id, cell_range: 'H6', dismissed: false },
      { id: second!.id, cell_range: 'H7', dismissed: true },
    ]);
  });

  it('opens a settled cell again when it cannot tell which cell it became', async () => {
    await load(withSecondCell());
    const h10 = (await cells()).find((cell) => cell.cell_range === 'H10');
    const added = await addAppRecord(alice.id);
    await pool.query('UPDATE records SET unsettled_cell_id = $1 WHERE id = $2', [h10!.id, added]);
    const fixture = withSecondCell();
    fixture.unknowns.at(-1)!.seen = 'ZZ-another kind';

    expect(await load(fixture)).toMatchObject({ cellsToSettle: 2, settledCellsReopened: 1 });

    const { rows } = await pool.query(
      'SELECT amount_minor, unsettled_cell_id FROM records WHERE id = $1',
      [added],
    );
    expect(rows).toEqual([{ amount_minor: 4200, unsettled_cell_id: null }]);
  });

  describe('when a row is added above the marked ones', () => {
    const coffee = { label: 'ZZ-coffee', amount: '12.5' };
    const rent = { label: 'ZZ-rent', amount: '500', direction: 'planned', date: null };
    const water = { label: 'ZZ-water', amount: '80', direction: 'planned', date: null };

    function rowsOf(...rows: Partial<FixtureRecord>[]): FixtureExtraction {
      const records = rows.map((row, index) =>
        aRecord({
          ...row,
          id: `ccccccccccccccc${index + 1}`,
          source: {
            file: 'ZZ-2026/ZZ-march.xlsx',
            sheet: 'ZZ-sheet',
            range: `B${index + 2}:D${index + 2}`,
          },
        }),
      );
      return { ...anExtraction(), records, unknowns: [] };
    }

    it('moves every mark to the record with the same values', async () => {
      await load(rowsOf(coffee, rent, water));
      const [first, second, third] = await Promise.all(
        ['ccccccccccccccc1', 'ccccccccccccccc2', 'ccccccccccccccc3'].map(recordOf),
      );
      const mine = { category: 'ZZ-mine', labels: ['ZZ-own'] };
      await changeRecord(pool, alice.id, first!.id, mine);
      await payBill(pool, alice.id, second!.id, {
        paidOn: '2026-03-21',
        storageId: null,
        saving: null,
      });
      await changeRecord(pool, alice.id, third!.id, mine);
      await payBill(pool, alice.id, third!.id, {
        paidOn: '2026-03-22',
        storageId: null,
        saving: null,
      });

      const counts = await load(rowsOf({ label: 'ZZ-new', amount: '7' }, coffee, rent, water));

      expect(counts).toMatchObject({
        marksMoved: 3,
        lostMarks: [],
        classificationsKept: 2,
        classificationsLost: 0,
        paidBillsKept: 2,
        billsPaidInSheet: [],
      });
      const classified = { category: 'ZZ-mine', labels: ['ZZ-own'], classified: true };
      const asSheet = { category: 'ZZ-food', labels: ['ZZ-daily'], classified: false };
      expect(await recordOf('ccccccccccccccc1')).toMatchObject(asSheet);
      expect(await recordOf('ccccccccccccccc2')).toMatchObject(classified);
      expect(await recordOf('ccccccccccccccc3')).toMatchObject(asSheet);
      expect(await recordOf('ccccccccccccccc4')).toMatchObject(classified);
      expect(await paymentOf('ccccccccccccccc2')).toMatchObject({ paid_on: null });
      expect(await paymentOf('ccccccccccccccc3')).toMatchObject({ paid_on: '2026-03-21' });
      expect(await paymentOf('ccccccccccccccc4')).toMatchObject({ paid_on: '2026-03-22' });
    });
  });

  it('names a record you added for a cell that the sheet can now read, and leaves it as it is', async () => {
    await load(withSecondCell());
    const [h10] = await cells();
    const added = await addAppRecord(alice.id);
    await pool.query('UPDATE records SET unsettled_cell_id = $1 WHERE id = $2', [h10!.id, added]);
    const fixture = anExtraction();
    fixture.records.push(
      aRecord({
        id: 'ccccccccccccccc1',
        amount: '42',
        source: { file: FILE_B, sheet: 'ZZ-sheet', range: 'G10:I10' },
      }),
    );

    expect(await load(fixture)).toMatchObject({
      doubled: [{ recordId: added, range: 'G10:I10' }],
    });

    const { rows } = await pool.query('SELECT amount_minor, label FROM records WHERE id = $1', [
      added,
    ]);
    expect(rows).toEqual([{ amount_minor: 4200, label: 'typed in the app' }]);
    expect(await load(fixture)).toMatchObject({ doubled: [] });
  });

  it('names a purchase added from the bank that is new in the sheet, until the sheet stays as it is', async () => {
    await load();
    const added = await addAppRecord(alice.id);
    await pool.query(`UPDATE records SET bank_ref = 'zz-1' WHERE id = $1`, [added]);
    expect(await load()).toMatchObject({ doubled: [] });

    const fixture = anExtraction();
    fixture.records.push(
      aRecord({
        id: 'ccccccccccccccc1',
        amount: '42.5',
        date: '2026-03-19',
        source: { file: FILE_B, sheet: 'ZZ-sheet', range: 'G10:I10' },
      }),
    );

    expect(await load(fixture)).toMatchObject({
      doubled: [{ recordId: added, range: 'G10:I10' }],
    });
    expect(await load(fixture)).toMatchObject({ doubled: [] });
  });

  it('keeps the earlier import whole when the review refuses the new one', async () => {
    await load();
    const record = await recordOf('aaaaaaaaaaaaaaa1');
    await changeRecord(pool, alice.id, record!.id, { category: 'ZZ-mine', labels: ['ZZ-own'] });
    const before = await fingerprint(pool);
    const fixture = anExtraction();
    fixture.records = fixture.records.filter((r) => r.id !== 'aaaaaaaaaaaaaaa1');
    const seen: number[] = [];

    const result = await importSheets(pool, 'alice', await extractionOf(fixture), {
      dryRun: false,
      review: async (client, userId, counts) => {
        const { rows } = await client.query<{ count: number }>(
          'SELECT count(*) AS count FROM records WHERE user_id = $1',
          [userId],
        );
        seen.push(rows[0]!.count, counts.lostMarks.length);
        return false;
      },
    });

    expect(result).toMatchObject({ kind: 'refused', counts: { lostMarks: [record!.id] } });
    expect(seen).toEqual([2, 1]);
    expect(differingParts(before, await fingerprint(pool))).toEqual([]);
    expect(await recordOf('aaaaaaaaaaaaaaa1')).toEqual({
      ...record,
      category: 'ZZ-mine',
      labels: ['ZZ-own'],
      classified: true,
    });
  });

  it('lets two imports at once finish one after the other', async () => {
    const counts = await Promise.all([load(), load()]);

    expect(counts.map((c) => c.records)).toEqual([3, 3]);
    expect(await rowCounts()).toMatchObject({ records: 3, balances: 1, source_cells: 4 });
  });

  it('moves an app record into the imported period that holds its day', async () => {
    const appRecord = await addAppRecord(alice.id);

    await load();

    const { rows } = await pool.query<{ period_start: string; period_end: string }>(
      'SELECT period_start, period_end FROM records WHERE id = $1',
      [appRecord],
    );
    expect(rows[0]).toEqual({ period_start: '2026-03-16', period_end: '2026-04-15' });
  });
});
