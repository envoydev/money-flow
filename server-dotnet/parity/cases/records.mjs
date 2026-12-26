import { PASSWORD, addUser } from '../data.mjs';
import {
  CAR,
  GOOD,
  changes,
  guards,
  refusedChanges,
  removes,
  wrongFields,
} from './record-changes.mjs';
import { addCategories, addRecords } from './rows.mjs';

const PATH = '/api/records';
const MAX = 999_999_999_999_999;

/** The records of a user: the list, its filters and sums, and every change of one record. */
export async function records(t) {
  await t.sql(...addUser('zz-rec'));
  await t.sql(...addUser('zz-rec-2'));
  const as = await t.signIn('zz-rec', PASSWORD);
  const other = await t.signIn('zz-rec-2', PASSWORD);
  await t.send('GET', PATH, { as, status: 200, name: 'no records' });
  const ids = await fill(t);
  const made = await creates(t, as, ids);
  await refusedCreates(t, as, ids);
  await lists(t, as, other, ids);
  await pages(t, as);
  await changes(t, as, { ...ids, ...made });
  await refusedChanges(t, as, { ...ids, ...made });
  await guards(t, as, other, ids);
  await removes(t, as, { ...ids, ...made });
}

async function fill(t) {
  const names = ['daily', 'mandatory', CAR, 'pot:zz-food', 'zz-x', 'ZZ-Car'];
  await addCategories(t, 'zz-rec', names);
  await t.sql(`UPDATE categories SET name_uk = 'ЗЗ-Авто' WHERE name = 'ZZ-Car'`);
  await t.sql(
    `INSERT INTO text_translations (user_id, original, uk)
     SELECT id, 'ZZ-bread', 'ЗЗ-хліб' FROM users WHERE username = 'zz-rec'`,
  );
  const rows = await addRecords(t, 'zz-rec', seeded());
  const [sheet, sheetToo, noDay] = rows;
  await addSheetCells(t, [sheet, sheetToo]);
  return { ...(await places(t)), sheet, noDay, ...(await moveLegs(t)) };
}

function seeded() {
  const row = (start, amount, more) => ({ start, amount, ...more });
  return [
    row('2026-03-16', 100, { day: '2026-03-18', category: 'daily', note: 'ZZ-bread' }),
    row('2026-03-16', 200, { day: '2026-03-18', category: 'mandatory' }),
    row('2026-03-16', 300, { category: 'zz-x', note: '100% a_b c\\d' }),
    row('2026-02-16', 9000, { day: '2026-02-20', direction: 'income' }),
    row('2026-02-16', -40, { day: '2026-02-20', currency: 'USD' }),
    row('2026-03-16', 700, { direction: 'transfer', category: CAR }),
    row('2026-03-16', -70, { direction: 'transfer', category: CAR }),
    row('2026-03-16', 60, { direction: 'transfer', category: 'mandatory' }),
    row('2026-03-16', 90, { direction: 'carry_over', category: CAR }),
    row('2026-03-16', 80, { direction: 'planned', day: '2026-03-30' }),
    row('2026-03-16', 15, { counted: false, category: 'ZZ-Car' }),
    row('2026-03-16', 25, { back: true, counted: false }),
    row('2026-03-16', 35, { category: 'zz-x', saving: CAR }),
    row('2027-01-16', 45),
  ];
}

async function addSheetCells(t, [first, second]) {
  await t.sql(
    `WITH file AS (
       INSERT INTO source_files (path, sha256, layout_group) VALUES ('zz/rec.xlsx', 'x', 'L01') RETURNING id
     ), cells AS (
       INSERT INTO source_cells (source_file_id, sheet, cell_range, extract_id, kind)
       SELECT file.id, 'ZZ-s', 'A' || n, 'zz-rec-' || n, 'record' FROM file, generate_series(1, 2) AS n
        ORDER BY n RETURNING id, cell_range
     )
     UPDATE records AS r SET source_cell_id = c.id FROM cells AS c
      WHERE r.id = CASE c.cell_range WHEN 'A1' THEN $1::bigint ELSE $2::bigint END`,
    [first, second],
  );
}

/** Accounts and cells of the sheets that nobody settled; the last of each is of another user. */
async function places(t) {
  const storages = await t.sql(
    `INSERT INTO storages (user_id, name, kind)
     SELECT u.id, given.name, 'other' FROM users AS u,
            (VALUES (1, 'zz-rec', 'ZZ-card'), (2, 'zz-rec', 'ZZ-cash'), (3, 'zz-rec-2', 'ZZ-far'))
            AS given (place, username, name)
      WHERE u.username = given.username ORDER BY given.place RETURNING id`,
  );
  const cells = await t.sql(
    `INSERT INTO unsettled_cells (user_id, file, sheet, cell_range, seen, question, dismissed_at)
     SELECT u.id, 'zz/rec.xlsx', 'ZZ-s', 'C' || given.place, 'ZZ-seen', 'ZZ-why?',
            CASE WHEN given.place = 2 THEN now() END
       FROM users AS u, (VALUES (1, 'zz-rec'), (2, 'zz-rec'), (3, 'zz-rec-2')) AS given (place, username)
      WHERE u.username = given.username ORDER BY given.place RETURNING id`,
  );
  const [card, cash, far] = storages.map(({ id }) => Number(id));
  const [open, dismissed, farCell] = cells.map(({ id }) => Number(id));
  return { card, cash, far, open, dismissed, farCell };
}

async function moveLegs(t) {
  const legs = await t.sql(
    `WITH move AS (
       INSERT INTO moves (user_id) SELECT id FROM users WHERE username = 'zz-rec' RETURNING id, user_id
     )
     INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction,
                          storage_id, move_id)
     SELECT move.user_id, '2026-03-17', '2026-03-16', '2026-04-15', side.amount, 'UAH', 'transfer', s.id, move.id
       FROM move, (VALUES (1, -50, 'ZZ-card'), (2, 50, 'ZZ-cash')) AS side (place, amount, name)
       JOIN storages AS s ON s.name = side.name ORDER BY side.place RETURNING id`,
  );
  const [leg, otherLeg] = legs.map(({ id }) => id);
  return { leg, otherLeg };
}

async function creates(t, as, { card, open }) {
  const bodies = [
    { labels: ['ZZ-Fuel', ' ZZ-Food ', 'zz-food'], note: '  ZZ-bread  ', category: 'daily' },
    { storageId: card, amountMinor: -MAX, note: '   ' },
    { saving: 'SAVINGS:ZZ-CAR', category: 'zz-new' },
    { direction: 'transfer', category: CAR, storageId: card },
    { direction: 'income', storageId: card, currency: 'EUR', category: null, labels: [] },
    { direction: 'planned', occurredOn: '2026-04-01', counted: false, note: 'x'.repeat(200) },
    { cameBack: true, saving: null },
    { labels: Array.from({ length: 20 }, (_, i) => `zz-${i}`) },
    { unsettledCellId: open },
  ];
  const made = [];
  for (const change of bodies) {
    const body = { ...GOOD, ...change };
    made.push(await t.send('POST', PATH, { as, body, status: 201 }));
  }
  const [labelled, inCard] = made.map((record) => record?.id);
  return { labelled, inCard };
}

async function refusedCreates(t, as, { card, far, open, dismissed, farCell }) {
  const refuse = (change, status = 400) =>
    t.send('POST', PATH, { as, body: { ...GOOD, ...change }, status });
  await refuse({ note: 'x'.repeat(201) });
  await refuse({ note: 'x'.repeat(1001) });
  await refuse({ labels: Array.from({ length: 21 }, (_, i) => `zz-${i}`) });
  await refuse({ direction: 'planned', storageId: card });
  await refuse({ direction: 'transfer', category: 'pot:zz-new', storageId: card });
  await refuse({ unsettledCellId: open }, 409);
  await refuse({ unsettledCellId: dismissed }, 409);
  await refuse({ unsettledCellId: farCell }, 404);
  await refuse({ storageId: far });
  await refuse({ currency: 'GBP' });
  await refuse({ direction: 'income', saving: CAR });
  await refuse({ saving: 'savings:zz-gone' });
  for (const change of wrongFields()) await refuse(change);
  for (const body of [{}, '[]', '{', 'null']) {
    await t.send('POST', PATH, { as, body, status: 400 });
  }
}

async function lists(t, as, other, { card, far }) {
  const filters = [
    ...['period=2026-03-16', 'year=2026', 'year=2027', 'category=daily', 'category=DAILY'],
    ...['category=-', `category=${encodeURIComponent(CAR)}`, 'label=zz-food', 'label=-'],
    ...[`account=${card}`, `account=${far}`, 'flow=deposit', 'flow=withdraw'],
    ...['counted=yes', 'counted=no', 'cameBack=yes', 'cameBack=no', 'planned=yes', 'planned=no'],
    ...['q=bread', 'q=100%25', 'q=a_b', 'q=c%5Cd', 'q=fuel', 'q=zz-nothing'],
    ...[`q=${encodeURIComponent('ХЛІБ')}`, `q=${encodeURIComponent('АВТО')}`],
    ...['q=every&qc=daily', 'q=every&qc=daily&qc=mandatory', 'qc=daily'],
    'period=2026-03-16&category=daily&counted=yes&flow=withdraw',
    'year=2026&label=-&planned=no&cameBack=no',
  ];
  for (const path of [PATH, `${PATH}/summary`, `${PATH}/labels`]) {
    await t.send('GET', path, { as, status: 200 });
    for (const query of filters) await t.send('GET', `${path}?${query}`, { as, status: 200 });
    await t.send('GET', path, { as: other, status: 200, name: `${path} of another` });
    for (const query of wrongQueries()) {
      await t.send('GET', `${path}?${query}`, { as, status: 400 });
    }
  }
}

function wrongQueries() {
  return [
    ...['q=', 'flow=up', 'counted=maybe', 'cameBack=maybe', 'planned=1', 'account=x', 'year=26'],
    ...['period=2026-02-30', 'period=x', 'category=', 'label=', `label=${'x'.repeat(61)}`],
    ...[Array.from({ length: 51 }, (_, i) => `qc=c${i}`).join('&'), 'a=1', 'year=2026&year=2027'],
  ];
}

async function pages(t, as) {
  let cursor = '';
  for (let page = 1; page <= 12 && cursor !== null; page += 1) {
    const name = `page ${page}`;
    const body = await t.send('GET', `${PATH}?limit=3${cursor}`, { as, status: 200, name });
    cursor = body?.nextCursor ? `&cursor=${body.nextCursor}` : null;
  }
  for (const limit of ['1', '100']) {
    await t.send('GET', `${PATH}?limit=${limit}`, { as, status: 200 });
  }
  const encoded = (value) => Buffer.from(value).toString('base64url');
  const cursors = [
    'abc',
    encoded('null'),
    encoded('{"d":"2026-03-16","i":5}'),
    encoded('{"d":"2026-02-30","o":"2026-03-16","i":5}'),
    encoded('{"d":"2026-03-16","o":"2026-03-16","i":"5"}'),
    'a+b',
    'x'.repeat(201),
  ];
  for (const wrong of cursors) await t.send('GET', `${PATH}?cursor=${wrong}`, { as, status: 400 });
  for (const query of ['limit=0', 'limit=101', 'limit=1000', 'limit=x', 'cursor=']) {
    await t.send('GET', `${PATH}?${query}`, { as, status: 400 });
  }
}
