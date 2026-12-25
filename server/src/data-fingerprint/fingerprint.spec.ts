import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { runDataFingerprint } from '../cli/data-fingerprint.ts';
import { migrate } from '../db/migrate.ts';
import { differingParts, fingerprint } from './fingerprint.ts';

const pool = createTestPool();
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fingerprint-'));
});

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 11 });
  await pool.query(`
    INSERT INTO users (name, username, password_hash) VALUES ('ZZ-user', 'zz-user', 'ZZ-hash');
    INSERT INTO categories (user_id, name) VALUES (1, 'ZZ-food');
    INSERT INTO tags (user_id, name) VALUES (1, 'ZZ-coffee'), (1, 'ZZ-tea');
    INSERT INTO storages (user_id, name, kind) VALUES (1, 'ZZ-bank', 'bank_account'), (1, 'ZZ-box', 'vault');
    INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor) VALUES (1, 1, 'UAH', 900);
    INSERT INTO records (user_id, category_id, occurred_on, period_start, period_end, amount_minor,
                         currency, direction, label, storage_id)
      VALUES (1, 1, '2026-11-20', '2026-11-16', '2026-12-15', 4200, 'UAH', 'spend', 'ZZ-note', 1),
             (1, 1, '2026-11-21', '2026-11-16', '2026-12-15', 700, 'USD', 'income', NULL, NULL);
    INSERT INTO record_tags (user_id, record_id, tag_id) VALUES (1, 1, 1);
    INSERT INTO category_plans (user_id, category_id, period_month, currency, amount_minor)
      VALUES (1, 1, '2026-11-01', 'UAH', 5000);
  `);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  await pool.end();
});

function io() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    deps: {
      pool,
      out: (line: string) => void out.push(line),
      err: (line: string) => void err.push(line),
    },
  };
}

describe('fingerprint', () => {
  it('is the same for the same data, before and after the new migrations', async () => {
    const before = await fingerprint(pool);
    expect(await fingerprint(pool)).toEqual(before);

    await migrate(pool);

    expect(differingParts(before, await fingerprint(pool))).toEqual([]);
  });

  it.each([
    [
      'amount',
      'UPDATE records SET amount_minor = 4201 WHERE id = 1',
      ['records', 'records by sheet cell', 'period totals', 'account balances'],
    ],
    [
      'note',
      `UPDATE records SET label = 'ZZ-other' WHERE id = 1`,
      ['records', 'records by sheet cell'],
    ],
    [
      'day',
      `UPDATE records SET occurred_on = '2026-11-22' WHERE id = 1`,
      ['records', 'records by sheet cell'],
    ],
    [
      'label',
      'UPDATE record_tags SET tag_id = 2 WHERE record_id = 1',
      ['record labels', 'labels by sheet cell'],
    ],
    [
      'counted mark',
      'UPDATE records SET counted = FALSE WHERE id = 1',
      ['records', 'records by sheet cell', 'period totals'],
    ],
    [
      'account',
      'UPDATE records SET storage_id = 2 WHERE id = 1',
      ['records', 'records by sheet cell', 'account balances'],
    ],
    ['plan', 'UPDATE category_plans SET amount_minor = 1', ['plans']],
    ['start day', 'UPDATE users SET period_start_day = 5', ['settings']],
    [
      'lost label',
      'DELETE FROM record_tags',
      ['rows record_tags', 'record labels', 'labels by sheet cell'],
    ],
  ])('changes only the parts a changed %s is in', async (_what, sql, parts) => {
    const before = await fingerprint(pool);

    await pool.query(sql);

    expect(differingParts(before, await fingerprint(pool)).toSorted()).toEqual(parts.toSorted());
  });

  it.each([
    [
      'paid day',
      `UPDATE records SET paid_on = '2026-11-25' WHERE id = 1`,
      ['records', 'records by sheet cell'],
    ],
    [
      'bank id',
      `UPDATE records SET bank_ref = 'zz-1' WHERE id = 1`,
      ['records', 'records by sheet cell'],
    ],
    [
      'savings goal',
      `INSERT INTO savings_goals (user_id, category_id, currency, target_minor) VALUES (1, 1, 'UAH', 900)`,
      ['rows savings_goals', 'savings goals'],
    ],
    [
      'category icon',
      `UPDATE categories SET icon = 'cart' WHERE id = 1`,
      ['names of categories and labels'],
    ],
    [
      'Ukrainian category name',
      `UPDATE categories SET name_uk = 'ЗЗ-Їжа' WHERE id = 1`,
      ['Ukrainian names'],
    ],
    [
      'Ukrainian label name',
      `UPDATE tags SET name_uk = 'ЗЗ-пальне' WHERE id = 1`,
      ['Ukrainian names'],
    ],
  ])('names the parts that a changed %s changes', async (_what, change, parts) => {
    await migrate(pool);
    const before = await fingerprint(pool);
    await pool.query(change);
    expect(differingParts(before, await fingerprint(pool)).sort()).toEqual([...parts].sort());
  });

  it('names the Ukrainian texts alone when one of them changes', async () => {
    await migrate(pool);
    await pool.query(
      `INSERT INTO text_translations (user_id, original, uk) VALUES (1, 'ЗЗ-хлеб', 'ЗЗ-хліб')`,
    );
    const before = await fingerprint(pool);

    await pool.query(`UPDATE text_translations SET uk = 'ЗЗ-булка'`);

    expect(differingParts(before, await fingerprint(pool))).toEqual(['Ukrainian texts']);
  });

  it('gives no Ukrainian texts for a database from before migration 0019', async () => {
    await migrate(pool, { upTo: 18 });

    const parts = await fingerprint(pool);

    expect(parts['rows text_translations']).toBe('0');
    expect(parts['Ukrainian texts']).toMatch(/^0 /);
  });

  it('names the emails alone when one of them changes', async () => {
    await migrate(pool);
    await pool.query(
      `INSERT INTO user_emails (user_id, email, confirmed_at) VALUES (1, 'a@zz.test', now())`,
    );
    const before = await fingerprint(pool);

    await pool.query(`UPDATE user_emails SET email = 'b@zz.test'`);

    expect(differingParts(before, await fingerprint(pool))).toEqual(['emails']);
  });

  it('gives no emails for a database from before migration 0020', async () => {
    await migrate(pool, { upTo: 19 });

    const parts = await fingerprint(pool);

    expect(parts['rows user_emails']).toBe('0');
    expect(parts['emails']).toMatch(/^0 /);
  });

  it('names the parts that a mark for money that came back changes', async () => {
    await migrate(pool);
    await pool.query('UPDATE records SET counted = FALSE WHERE id = 1');
    const before = await fingerprint(pool);

    await pool.query('UPDATE records SET came_back = TRUE WHERE id = 1');

    expect(differingParts(before, await fingerprint(pool))).toEqual([
      'records',
      'records by sheet cell',
    ]);
  });

  it('names the records parts when a saving is set, and 0 differences across migration 0021', async () => {
    await migrate(pool, { upTo: 20 });
    const before = await fingerprint(pool);
    await migrate(pool, { upTo: 21 });
    expect(differingParts(before, await fingerprint(pool))).toEqual([]);

    await pool.query(`INSERT INTO categories (user_id, name) VALUES (1, 'savings:ZZ')`);
    await pool.query('UPDATE records SET storage_id = NULL WHERE id = 1');
    const unpaid = await fingerprint(pool);
    await pool.query(
      `UPDATE records SET saving_id = (SELECT id FROM categories WHERE name = 'savings:ZZ') WHERE id = 1`,
    );

    expect(differingParts(unpaid, await fingerprint(pool))).toEqual([
      'records',
      'records by sheet cell',
    ]);
  });

  it('names an account that was filled in, and 0 differences across migration 0022', async () => {
    await migrate(pool, { upTo: 21 });
    const before = await fingerprint(pool);
    await migrate(pool, { upTo: 22 });
    expect(differingParts(before, await fingerprint(pool))).toEqual([]);

    await pool.query('UPDATE records SET storage_id = NULL WHERE id = 1');
    const unnamed = await fingerprint(pool);
    await pool.query(
      `UPDATE records SET storage_id = (SELECT min(id) FROM storages), storage_basis = 'guess' WHERE id = 1`,
    );

    expect(differingParts(unnamed, await fingerprint(pool))).toEqual([
      'records',
      'records by sheet cell',
    ]);
  });

  it('names the records parts when only the reason of an account changes', async () => {
    await migrate(pool, { upTo: 22 });
    await pool.query(`UPDATE records SET storage_basis = 'guess' WHERE id = 1`);
    const guessed = await fingerprint(pool);
    await pool.query(`UPDATE records SET storage_basis = 'bank' WHERE id = 1`);

    expect(differingParts(guessed, await fingerprint(pool))).toEqual([
      'records',
      'records by sheet cell',
    ]);
  });

  it('gives 0 differences across migration 0023', async () => {
    await migrate(pool, { upTo: 22 });
    const before = await fingerprint(pool);

    await migrate(pool, { upTo: 23 });

    expect(differingParts(before, await fingerprint(pool))).toEqual([]);
  });

  it.each([
    ['day', `UPDATE storage_openings SET as_of = '2026-03-11'`],
    ['source', 'UPDATE storage_openings SET from_bank = TRUE'],
  ])('names the start amounts alone when only the %s of one changes', async (_what, change) => {
    await migrate(pool, { upTo: 23 });
    await pool.query('UPDATE records SET storage_id = NULL WHERE id = 1');
    await pool.query(`UPDATE storage_openings SET as_of = '2026-03-10'`);
    const before = await fingerprint(pool);

    await pool.query(change);

    expect(differingParts(before, await fingerprint(pool))).toEqual(['start amounts']);
  });

  it.each([
    ['a bank amount of the day of a record', '2026-11-20', true, true],
    ['a count of the day of a record', '2026-11-20', false, false],
    ['a count of the day after a record', '2026-11-21', false, true],
  ])('leaves out of the balance the records before %s', async (_what, asOf, fromBank, leftOut) => {
    await migrate(pool, { upTo: 23 });
    const before = await fingerprint(pool);

    await pool.query('UPDATE storage_openings SET as_of = $1, from_bank = $2', [asOf, fromBank]);

    expect(differingParts(before, await fingerprint(pool))).toEqual(
      leftOut ? ['account balances', 'start amounts'] : ['start amounts'],
    );
  });

  it('takes the day a bill was paid, not the day it was due', async () => {
    await migrate(pool, { upTo: 23 });
    await pool.query(`UPDATE storage_openings SET as_of = '2026-11-20', from_bank = TRUE`);
    const before = await fingerprint(pool);

    await pool.query(`UPDATE records SET paid_on = '2026-11-25' WHERE id = 1`);

    expect(differingParts(before, await fingerprint(pool))).toContain('account balances');
  });

  it('counts a part that is missing on either side as a difference', () => {
    expect(differingParts({ a: '1', b: '2' }, { a: '1' })).toEqual(['b']);
    expect(differingParts({ a: '1' }, { a: '1', c: '3' })).toEqual(['c']);
  });
});

describe('runDataFingerprint', () => {
  it('saves, then says 0 differences, and shows no name, note or amount', async () => {
    const file = join(dir, 'same.json');
    const { out, err, deps } = io();

    expect(await runDataFingerprint(['--save', file], deps)).toBe(0);
    expect(await runDataFingerprint(['--compare', file], deps)).toBe(0);

    expect(out.at(-1)).toBe('0 differences');
    expect(err).toEqual([]);
    const shown = `${out.join('\n')}${await readFile(file, 'utf8')}`;
    expect(shown).not.toMatch(/ZZ-|4200|zz-user/);
  });

  it('names what differs and exits 1', async () => {
    const file = join(dir, 'changed.json');
    const { out, deps } = io();
    await runDataFingerprint(['--save', file], deps);
    await pool.query(`UPDATE records SET label = 'ZZ-other' WHERE id = 1`);

    expect(await runDataFingerprint(['--compare', file], deps)).toBe(1);

    expect(out).toContain('differs: records');
    expect(out.at(-1)).toBe('2 differences');
  });

  it('never replaces a saved file, so a second save cannot hide a loss', async () => {
    const file = join(dir, 'once.json');
    await runDataFingerprint(['--save', file], io().deps);
    const saved = await readFile(file, 'utf8');
    await pool.query('DELETE FROM record_tags');
    const { err, deps } = io();

    expect(await runDataFingerprint(['--save', file], deps)).toBe(1);

    expect(err).toEqual(['the file exists already - nothing saved']);
    expect(await readFile(file, 'utf8')).toBe(saved);
  });

  it.each([[['--save']], [['--other', 'x']], [['--compare', 'a', 'b']]])(
    'explains itself for %j and exits 1',
    async (argv) => {
      const { err, deps } = io();

      expect(await runDataFingerprint(argv, deps)).toBe(1);
      expect(err[0]).toMatch(/^usage: /);
    },
  );

  it.each([
    ['is not there', null],
    ['is not a fingerprint', '[1, 2]'],
    ['is empty', '{}'],
  ])('never passes when the saved file %s', async (_what, text) => {
    const file = join(dir, 'bad.json');
    await rm(file, { force: true });
    if (text !== null) await writeFile(file, text);
    const { err, deps } = io();

    expect(await runDataFingerprint(['--compare', file], deps)).toBe(1);
    expect(err).toHaveLength(1);
  });
});
