import { PASSWORD, addUser } from '../data.mjs';

const CELLS = '/api/unsettled';

/** The check of a sheet period and the cells that nobody settled yet. */
export async function workbook(t) {
  await t.sql(...addUser('zz-sheets'));
  await t.sql(...addUser('zz-sheets-2'));
  const as = await t.signIn('zz-sheets', PASSWORD);
  const other = await t.signIn('zz-sheets-2', PASSWORD);
  await t.send('GET', CELLS, { as, status: 200, name: 'no cells' });
  await t.send('GET', '/api/periods/2026-03-16/check', { as, status: 200, name: 'no files' });
  await fill(t);
  await checks(t, as, other);
  await lists(t, as, other);
  await dismisses(t, as, other);
}

/** Two files: the second has one record that moved to a later period. */
async function fill(t) {
  await t.sql(
    `WITH files AS (
       INSERT INTO source_files (path, sha256, layout_group)
       SELECT 'zz/' || n || '-ґ.xlsx', 'x', 'L01' FROM generate_series(1, 2) AS n ORDER BY n
       RETURNING id, path
     ), cells AS (
       INSERT INTO source_cells (source_file_id, sheet, cell_range, extract_id, kind)
       SELECT f.id, 'ZZ-s', 'A' || n, f.path || n, 'record' FROM files AS f, generate_series(1, 5) AS n
        ORDER BY f.path, n RETURNING id, cell_range
     )
     INSERT INTO records (user_id, source_cell_id, period_start, period_end, amount_minor, currency, direction,
                          user_classified_at)
     SELECT u.id, c.id, CASE c.cell_range WHEN 'A5' THEN '2026-04-16'::date ELSE '2026-03-16' END, '2026-05-15',
            5, 'UAH', 'spend', CASE c.cell_range WHEN 'A1' THEN now() END
       FROM users AS u, cells AS c WHERE u.username = 'zz-sheets' ORDER BY c.id`,
  );
  await t.sql(
    `INSERT INTO records (user_id, period_start, period_end, amount_minor, currency, direction)
     SELECT id, '2026-03-16', '2026-04-15', 5, 'UAH', 'spend' FROM users WHERE username = 'zz-sheets'`,
  );
  await t.sql(
    `INSERT INTO sheet_totals (user_id, file, sheet, cell, status, cached, expected, difference, left_out, reason)
     SELECT u.id, 'zz/' || f || '-ґ.xlsx', 'ZZ-s', 'B' || n,
            (ARRAY['pass', 'fail', 'unverifiable'])[1 + n % 3], '1' || n || '.50', NULL, '-0.5', n, 'ZZ "x" <ї>'
       FROM users AS u, generate_series(1, 2) AS f, generate_series(1, 11) AS n
      WHERE u.username = 'zz-sheets' ORDER BY f, n`,
  );
  await t.sql(
    `INSERT INTO unsettled_cells (user_id, file, sheet, cell_range, seen, question, period_start, period_end,
                                  dismissed_at)
     SELECT u.id, 'zz/' || (1 + n % 2) || '-ґ.xlsx', 'ZZ-' || (n % 3), 'C' || n,
            CASE WHEN n % 4 > 0 THEN 'ZZ-seen ' || n END, 'ZZ-why?',
            CASE WHEN n % 5 > 0 THEN '2026-03-16'::date END, CASE WHEN n % 5 > 0 THEN '2026-04-15'::date END,
            CASE WHEN n % 9 = 0 THEN now() END
       FROM users AS u, generate_series(1, 120) AS n WHERE u.username = 'zz-sheets' ORDER BY n`,
  );
  await t.sql(
    `INSERT INTO records (user_id, unsettled_cell_id, period_start, period_end, amount_minor, currency, direction)
     SELECT user_id, id, '2026-03-16', '2026-04-15', 5, 'UAH', 'spend' FROM unsettled_cells
      WHERE cell_range IN ('C7', 'C9') ORDER BY id`,
  );
}

async function checks(t, as, other) {
  for (const start of ['2026-03-16', '2026-04-16', '1999-01-01']) {
    await t.send('GET', `/api/periods/${start}/check`, { as, status: 200 });
  }
  const path = '/api/periods/2026-03-16/check';
  await t.send('GET', path, { as: other, status: 200, name: 'the check of another' });
  await t.send('GET', path, { status: 401 });
  for (const start of ['2026-02-30', 'x', '2026-3-1']) {
    await t.send('GET', `/api/periods/${start}/check`, { as, status: 400 });
  }
}

async function lists(t, as, other) {
  for (const status of ['open', 'recorded', 'dismissed']) {
    await t.send('GET', `${CELLS}?status=${status}`, { as, status: 200 });
  }
  let page = await t.send('GET', CELLS, { as, status: 200 });
  while (page.nextCursor !== null) {
    page = await t.send('GET', `${CELLS}?cursor=${page.nextCursor}`, { as, status: 200 });
  }
  await t.send('GET', `${CELLS}?cursor=999999999`, { as, status: 200 });
  await t.send('GET', CELLS, { as: other, status: 200, name: 'cells of another' });
  await t.send('GET', CELLS, { status: 401 });
  for (const query of [
    'status=x',
    'status=',
    'cursor=0',
    'cursor=x',
    'a=1',
    'status=open&status=open',
  ]) {
    await t.send('GET', `${CELLS}?${query}`, { as, status: 400 });
  }
}

async function dismisses(t, as, other) {
  const rows = await t.sql(
    `SELECT id, cell_range FROM unsettled_cells WHERE cell_range IN ('C1', 'C7', 'C9', 'C18')`,
  );
  const idOf = (range) => rows.find(({ cell_range }) => cell_range === range).id;
  for (const range of ['C1', 'C7', 'C9', 'C18']) {
    await t.send('GET', `${CELLS}/${idOf(range)}`, { as, status: 200, name: `cell ${range}` });
  }
  const one = `${CELLS}/${idOf('C1')}`;
  await t.send('GET', one, { as: other, status: 404 });
  await t.send('GET', one, { status: 401 });
  await t.send('PATCH', one, { body: { dismissed: true }, status: 401 });
  await t.send('PATCH', one, { as: other, body: { dismissed: true }, status: 404 });
  for (const body of [{}, { dismissed: null }, { dismissed: 1 }, { dismissed: true, a: 1 }]) {
    await t.send('PATCH', one, { as, body, status: 400 });
  }
  for (const dismissed of [true, true, false, false]) {
    await t.send('PATCH', one, { as, body: { dismissed }, status: 200 });
  }
  for (const dismissed of [true, false]) {
    await t.send('PATCH', `${CELLS}/${idOf('C7')}`, { as, body: { dismissed } });
  }
  for (const id of ['0', 'x', '01']) {
    await t.send('GET', `${CELLS}/${id}`, { as, status: 400 });
    await t.send('PATCH', `${CELLS}/${id}`, { as, body: { dismissed: true }, status: 400 });
  }
  await t.send('GET', `${CELLS}/999999999`, { as, status: 404 });
  await t.send('PATCH', `${CELLS}/999999999`, { as, body: { dismissed: true }, status: 404 });
}
