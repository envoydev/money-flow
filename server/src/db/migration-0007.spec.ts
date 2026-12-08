import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
let userId: number;
let fileId: number;
let cells = 0;

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 6 });
  const user = await pool.query<{ id: number }>(
    "INSERT INTO users (name, username, password_hash) VALUES ('ZZ-user', 'zz-user', 'ZZ-hash') RETURNING id",
  );
  userId = user.rows[0]!.id;
  const file = await pool.query<{ id: number }>(
    "INSERT INTO source_files (path, sha256, layout_group) VALUES ('ZZ-2026/ZZ-november.xlsx', 'ZZ-hash', 'L05') RETURNING id",
  );
  fileId = file.rows[0]!.id;
});

afterAll(async () => {
  await pool.end();
});

async function imported(day: string | null, start: string, end: string): Promise<number> {
  cells += 1;
  const cell = await pool.query<{ id: number }>(
    "INSERT INTO source_cells (source_file_id, sheet, cell_range, extract_id, kind) VALUES ($1, 'ZZ-sheet', $2, $3, 'record') RETURNING id",
    [fileId, `B${cells}`, `ZZ-extract-${cells}`],
  );
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, source_cell_id, occurred_on, period_start, period_end, amount_minor, currency, direction)
     VALUES ($1, $2, $3, $4, $5, 100, 'UAH', 'spend') RETURNING id`,
    [userId, cell.rows[0]!.id, day, start, end],
  );
  return rows[0]!.id;
}

async function enteredInApp(day: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction)
     VALUES ($1, $2, $2, $2, 100, 'UAH', 'spend') RETURNING id`,
    [userId, day],
  );
  return rows[0]!.id;
}

async function periodOf(id: number): Promise<[string, string]> {
  const { rows } = await pool.query<{ start: string; end: string }>(
    "SELECT to_char(period_start, 'YYYY-MM-DD') AS start, to_char(period_end, 'YYYY-MM-DD') AS end FROM records WHERE id = $1",
    [id],
  );
  return [rows[0]!.start, rows[0]!.end];
}

async function periodFor(day: string): Promise<[string, string]> {
  const { rows } = await pool.query<{ start: string; end: string }>(
    "SELECT to_char(period_start, 'YYYY-MM-DD') AS start, to_char(period_end, 'YYYY-MM-DD') AS end FROM period_for($1, $2)",
    [userId, day],
  );
  return [rows[0]!.start, rows[0]!.end];
}

async function columns(table: string): Promise<string[]> {
  const { rows } = await pool.query<{ column_name: string }>(
    'SELECT column_name FROM information_schema.columns WHERE table_name = $1',
    [table],
  );
  return rows.map((r) => r.column_name);
}

describe('migration 0007 sheet periods', () => {
  it('moves a record entered in the app into the imported period that holds its day', async () => {
    await imported('2026-11-20', '2026-11-16', '2026-12-15');
    const app = await enteredInApp('2026-12-07');

    await migrate(pool, { upTo: 7 });

    expect(await periodOf(app)).toEqual(['2026-11-16', '2026-12-15']);
  });

  it('computes a 16th-to-15th period where no imported period holds the day', async () => {
    await imported('2026-11-20', '2026-11-16', '2026-12-15');
    const app = await enteredInApp('2027-02-03');

    await migrate(pool, { upTo: 7 });

    expect(await periodOf(app)).toEqual(['2027-01-16', '2027-02-15']);
  });

  it('keeps an imported record in its sheet period', async () => {
    const late = await imported('2026-11-29', '2026-10-16', '2026-11-15');

    await migrate(pool, { upTo: 7 });

    expect(await periodOf(late)).toEqual(['2026-10-16', '2026-11-15']);
  });

  it('clamps a computed period so it never overlaps an imported one on either side', async () => {
    await imported('2026-12-20', '2026-12-16', '2027-01-15');
    await imported('2027-03-20', '2027-03-16', '2027-04-15');
    await migrate(pool, { upTo: 7 });
    await pool.query('UPDATE users SET period_start_day = 1 WHERE id = $1', [userId]);

    expect(await periodFor('2027-01-20')).toEqual(['2027-01-16', '2027-01-31']);
    expect(await periodFor('2027-03-05')).toEqual(['2027-03-01', '2027-03-15']);
    expect(await periodFor('2027-02-10')).toEqual(['2027-02-01', '2027-02-28']);
  });

  it('takes the latest start when two imported periods hold the day', async () => {
    await imported('2026-12-02', '2026-12-01', '2026-12-31');
    await imported('2026-12-19', '2026-12-18', '2026-12-25');
    await migrate(pool, { upTo: 7 });

    expect(await periodFor('2026-12-20')).toEqual(['2026-12-18', '2026-12-25']);
  });

  it('refuses a start day past 28', async () => {
    await migrate(pool, { upTo: 7 });

    await expect(
      pool.query('UPDATE users SET period_start_day = 29 WHERE id = $1', [userId]),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('goes down to 0006 with single-day app periods and applies again', async () => {
    await imported('2026-11-20', '2026-11-16', '2026-12-15');
    const app = await enteredInApp('2026-12-07');
    await migrate(pool, { upTo: 7 });

    await down(pool, 6);
    expect(await periodOf(app)).toEqual(['2026-12-07', '2026-12-07']);
    expect(await columns('users')).not.toContain('period_start_day');
    expect(await columns('records')).not.toContain('user_classified_at');

    await migrate(pool, { upTo: 7 });
    expect(await periodOf(app)).toEqual(['2026-11-16', '2026-12-15']);
    expect(await columns('records')).toContain('user_classified_at');
  });
});
