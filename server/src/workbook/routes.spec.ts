import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { signIn, type SignedIn } from '../../test/session.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { buildApp } from '../app.ts';
import { authPlugin } from '../auth/routes.ts';
import { migrate } from '../db/migrate.ts';
import { createBaseApp } from '../http/base.ts';
import { workbookPlugin } from './routes.ts';

const FILE = 'ZZ-2026/ZZ-november.xlsx';
const NOVEMBER = { start: '2026-11-16', end: '2026-12-15' };
const DECEMBER = { start: '2026-12-16', end: '2027-01-15' };

const pool = createTestPool();
let app: FastifyInstance;
let alice: TestUser;
let bob: TestUser;
let asAlice: SignedIn;
let cellNumber = 0;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  await pool.query('TRUNCATE source_files RESTART IDENTITY CASCADE');
  alice = await createTestUser(pool, 'alice');
  bob = await createTestUser(pool, 'bob');
  app = createBaseApp();
  await app.register(authPlugin, { pool });
  await app.register(workbookPlugin, { pool });
  await app.ready();
  asAlice = await signIn(app, alice);
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

async function imported(
  userId: number,
  period: { start: string; end: string },
  classified = false,
): Promise<number> {
  cellNumber += 1;
  const file = await pool.query<{ id: number }>(
    `INSERT INTO source_files (path, sha256, layout_group) VALUES ($1, 'ZZ-hash', 'L05')
     ON CONFLICT (path) DO UPDATE SET path = EXCLUDED.path RETURNING id`,
    [FILE],
  );
  const cell = await pool.query<{ id: number }>(
    `INSERT INTO source_cells (source_file_id, sheet, cell_range, extract_id, kind)
     VALUES ($1, 'ZZ-sheet', $2, $3, 'record') RETURNING id`,
    [file.rows[0]!.id, `B${cellNumber}`, `ZZ-extract-${cellNumber}`],
  );
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, source_cell_id, occurred_on, period_start, period_end, amount_minor, currency, direction, user_classified_at)
     VALUES ($1, $2, $3, $3, $4, 100, 'UAH', 'spend', CASE WHEN $5 THEN now() END) RETURNING id`,
    [userId, cell.rows[0]!.id, period.start, period.end, classified],
  );
  return rows[0]!.id;
}

async function appRecord(userId: number, cellId: number | null = null): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, unsettled_cell_id)
     VALUES ($1, '2026-11-20', $2, $3, 100, 'UAH', 'spend', $4) RETURNING id`,
    [userId, NOVEMBER.start, NOVEMBER.end, cellId],
  );
  return rows[0]!.id;
}

async function total(userId: number, cell: string, status: string, difference: string | null) {
  await pool.query(
    `INSERT INTO sheet_totals (user_id, file, sheet, cell, status, cached, expected, difference, left_out, reason)
     VALUES ($1, $2, 'ZZ-sheet', $3, $4, '100', '105', $5, 0, '')`,
    [userId, FILE, cell, status, difference],
  );
}

async function unsettled(userId: number, range: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO unsettled_cells (user_id, file, sheet, cell_range, seen, question, period_start, period_end)
     VALUES ($1, $2, 'ZZ-sheet', $3, 'ZZ-seen', 'ZZ-question', $4, $5) RETURNING id`,
    [userId, FILE, range, NOVEMBER.start, NOVEMBER.end],
  );
  return rows[0]!.id;
}

function get(url: string, as: SignedIn = asAlice) {
  return app.inject({ method: 'GET', url, cookies: as.cookies });
}

function dismiss(id: number, dismissed: boolean, as: SignedIn = asAlice) {
  return app.inject({
    method: 'PATCH',
    url: `/api/unsettled/${id}`,
    payload: { dismissed },
    cookies: as.cookies,
    headers: as.headers,
  });
}

interface CellPage {
  items: { id: number; status: string; recordId: number | null }[];
  nextCursor: string | null;
}

describe('GET /api/periods/:start/check', () => {
  it('reports each file of the period with its totals, open cells and changes', async () => {
    await imported(alice.id, NOVEMBER);
    await imported(alice.id, NOVEMBER);
    await imported(alice.id, NOVEMBER, true);
    await imported(alice.id, DECEMBER);
    await appRecord(alice.id);
    await total(alice.id, 'B30', 'pass', '0');
    await total(alice.id, 'C30', 'pass', '0');
    await total(alice.id, 'D30', 'fail', '-5');
    await unsettled(alice.id, 'E1');
    await unsettled(alice.id, 'E2');
    await total(bob.id, 'B30', 'fail', '-9');

    const res = await get('/api/periods/2026-11-16/check');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      files: [
        {
          file: 'ZZ-november.xlsx',
          totals: { pass: 2, fail: 1, unverifiable: 0 },
          failing: [
            {
              sheet: 'ZZ-sheet',
              cell: 'D30',
              cached: '100',
              expected: '105',
              difference: '-5',
              leftOut: 0,
              reason: '',
            },
          ],
          openCells: 2,
          movedLate: 1,
        },
      ],
      changedInApp: 2,
    });
  });

  it('counts a sheet bill that was paid in the app as changed in the app', async () => {
    const bill = await imported(alice.id, NOVEMBER);
    await pool.query(`UPDATE records SET paid_on = '2026-11-20' WHERE id = $1`, [bill]);

    const res = await get('/api/periods/2026-11-16/check');

    expect(res.json()).toMatchObject({ changedInApp: 1 });
  });

  it('answers an unknown period with no files and a malformed one with 400', async () => {
    expect((await get('/api/periods/2020-01-16/check')).json()).toEqual({
      files: [],
      changedInApp: 0,
    });
    expect((await get('/api/periods/2026-02-30/check')).statusCode).toBe(400);
  });
});

describe('the unsettled cells', () => {
  it('lists open cells, and a dismissed one moves to the dismissed list', async () => {
    const first = await unsettled(alice.id, 'E1');
    await unsettled(alice.id, 'E2');
    await unsettled(bob.id, 'E3');

    expect((await get('/api/unsettled?status=open')).json<CellPage>().items).toHaveLength(2);

    const res = await dismiss(first, true);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: first, status: 'dismissed' });
    expect((await get('/api/unsettled?status=open')).json<CellPage>().items).toHaveLength(1);
    expect((await get('/api/unsettled?status=dismissed')).json<CellPage>().items).toMatchObject([
      { id: first },
    ]);
    expect((await dismiss(first, false)).json()).toMatchObject({ status: 'open' });
  });

  it('returns one cell with every field', async () => {
    const id = await unsettled(alice.id, 'E1');

    expect((await get(`/api/unsettled/${id}`)).json()).toEqual({
      id,
      file: 'ZZ-november.xlsx',
      sheet: 'ZZ-sheet',
      cell: 'E1',
      seen: 'ZZ-seen',
      question: 'ZZ-question',
      periodStart: NOVEMBER.start,
      periodEnd: NOVEMBER.end,
      status: 'open',
      recordId: null,
    });
  });

  it('pages 50 at a time', async () => {
    for (let i = 1; i <= 51; i += 1) await unsettled(alice.id, `F${String(i).padStart(3, '0')}`);

    const first = (await get('/api/unsettled?status=open')).json<CellPage>();
    const second = (
      await get(`/api/unsettled?status=open&cursor=${first.nextCursor}`)
    ).json<CellPage>();

    expect(first.items).toHaveLength(50);
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
  });

  it('shows a recorded cell with its record and refuses to dismiss it', async () => {
    const id = await unsettled(alice.id, 'E1');
    const recordId = await appRecord(alice.id, id);

    expect((await get('/api/unsettled?status=recorded')).json<CellPage>().items).toMatchObject([
      { id, status: 'recorded', recordId },
    ]);
    const res = await dismiss(id, true);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.reason).toBe('cell_has_record');
  });

  it("answers another user's cell with 404", async () => {
    const id = await unsettled(bob.id, 'E1');

    expect((await get(`/api/unsettled/${id}`)).statusCode).toBe(404);
    const res = await dismiss(id, true);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.reason).toBe('cell_missing');
  });

  it.each(['?status=closed', '?cursor=abc', '?other=1'])('refuses %s with 400', async (query) => {
    expect((await get(`/api/unsettled${query}`)).statusCode).toBe(400);
  });

  it('answers 403 for a PATCH without the XSRF header', async () => {
    const id = await unsettled(alice.id, 'E1');

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/unsettled/${id}`,
      payload: { dismissed: true },
      cookies: asAlice.cookies,
    });

    expect(res.statusCode).toBe(403);
  });
});

describe('the whole app', () => {
  it.each(['/api/periods?today=2026-12-07', '/api/unsettled', '/api/names', '/api/settings'])(
    'answers 401, not 404, on %s without a session',
    async (url) => {
      const whole = await buildApp({ pool, staticDir: null });
      await whole.ready();
      try {
        expect((await whole.inject({ method: 'GET', url })).statusCode).toBe(401);
      } finally {
        await whole.close();
      }
    },
  );
});
