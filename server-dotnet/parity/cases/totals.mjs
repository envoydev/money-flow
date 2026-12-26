import { PASSWORD, addUser } from '../data.mjs';
import { addCategories, addRecords } from './rows.mjs';

const YEAR = '/api/totals';
const PERIODS = '/api/totals/periods';

/** The sums of a year by month, and of the latest periods. */
export async function totals(t) {
  await t.sql(...addUser('zz-totals'));
  await t.sql(...addUser('zz-totals-2'));
  const as = await t.signIn('zz-totals', PASSWORD);
  const other = await t.signIn('zz-totals-2', PASSWORD);
  await t.send('GET', `${YEAR}?year=2026`, { as, status: 200, name: 'an empty year' });
  await t.send('GET', `${PERIODS}?end=2026-03-16&count=3`, { as, status: 200, name: 'no periods' });
  await fill(t);
  await years(t, as, other);
  await periods(t, as, other);
}

/** Every direction in every kind of category, counted, not counted and come back. */
async function fill(t) {
  const names = ['zz-food', 'savings:zz-a', 'pot:zz-b', 'income', 'carry_over'];
  await addCategories(t, 'zz-totals', names);
  const starts = ['2025-12-16', '2026-01-16', '2026-02-16', '2026-03-16', '2027-01-16'];
  const directions = ['spend', 'income', 'transfer', 'planned', 'carry_over'];
  const rows = starts.flatMap((start, s) =>
    [null, ...names].flatMap((category, c) =>
      directions.map((direction, d) => ({
        start,
        category,
        direction,
        amount: 10_000 * (s + 1) + 100 * c + d,
        currency: d === 1 && c === 2 ? 'USD' : 'UAH',
      })),
    ),
  );
  const start = '2026-02-16';
  await addRecords(t, 'zz-totals', [
    ...rows,
    { start, amount: 7, counted: false },
    { start, amount: 9, counted: false, back: true },
    { start, amount: 9, direction: 'income', counted: false, back: true },
    { start, amount: 900_719_925_474_099, currency: 'EUR' },
    { start, amount: -300, currency: 'EUR' },
    { start, amount: 55, saving: 'savings:zz-a', category: 'zz-food' },
    { start: '0001-01-16', amount: 5 },
    { start: '9998-12-16', amount: 6 },
    { start, end: '2026-04-01', amount: 4, direction: 'planned', currency: 'USD' },
  ]);
}

async function years(t, as, other) {
  for (const year of ['2026', '2025', '2027', '2024', '0001', '9998']) {
    await t.send('GET', `${YEAR}?year=${year}`, { as, status: 200 });
  }
  await t.send('GET', `${YEAR}?year=2026`, { as: other, status: 200, name: 'the year of another' });
  await t.send('GET', `${YEAR}?year=2026`, { status: 401 });
  const wrong = ['', '?year=', '?year=26', '?year=0000', '?year=9999', '?year=2026&a=1', '?year=x'];
  for (const query of [...wrong, '?year=2026&year=2025', '?year=%202026', '?year=2026%0A']) {
    await t.send('GET', `${YEAR}${query}`, { as, status: 400 });
  }
}

async function periods(t, as, other) {
  for (const query of [
    ...['end=2026-03-16&count=1', 'end=2026-03-16&count=3', 'end=2026-03-15&count=24'],
    ...['end=9999-12-31&count=24', 'end=0001-01-01&count=5', 'count=2&end=2027-01-16'],
  ]) {
    await t.send('GET', `${PERIODS}?${query}`, { as, status: 200 });
  }
  const good = 'end=2026-03-16&count=3';
  await t.send('GET', `${PERIODS}?${good}`, { as: other, status: 200, name: 'periods of another' });
  await t.send('GET', `${PERIODS}?${good}`, { status: 401 });
  for (const query of [
    ...['', 'end=2026-03-16', 'count=3', 'end=2026-02-30&count=3', 'end=x&count=3'],
    ...['end=2026-03-16&count=0', 'end=2026-03-16&count=25', 'end=2026-03-16&count=03'],
    ...[`${good}&a=1`, `${good}&count=4`, 'end=0000-01-01&count=3', 'end=2026-02-30&count=0'],
  ]) {
    await t.send('GET', `${PERIODS}?${query}`, { as, status: 400 });
  }
}
