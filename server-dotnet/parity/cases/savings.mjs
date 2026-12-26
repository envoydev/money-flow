import { PASSWORD, addUser } from '../data.mjs';
import { addCategories, addRecords } from './rows.mjs';

const PATH = '/api/savings';
const GOALS = '/api/savings/goals';
const MAX = 999_999_999_999_999;

/** Savings and set-aside lists with what they hold, and their goals. */
export async function savings(t) {
  await t.sql(...addUser('zz-saver'));
  await t.sql(...addUser('zz-saver-2'));
  const as = await t.signIn('zz-saver', PASSWORD);
  const other = await t.signIn('zz-saver-2', PASSWORD);
  await t.send('GET', `${PATH}?period=2026-03-16`, { as, status: 200, name: 'no savings' });
  await fill(t);
  await creates(t, as);
  await goals(t, as, other);
  await reads(t, as, other);
  await removes(t, as, other);
}

async function fill(t) {
  await addCategories(t, 'zz-saver', ['savings:zz-Trip', 'savings:zz-car', 'pot:zz-food', 'zz-x']);
  const trip = 'savings:zz-Trip';
  const car = 'savings:zz-car';
  const row = (start, amount, direction, more) => ({ start, amount, direction, ...more });
  await addRecords(t, 'zz-saver', [
    row('2026-01-16', 9000, 'transfer', { category: trip }),
    row('2026-02-16', 5000, 'carry_over', { category: trip }),
    row('2026-02-16', 700, 'transfer', { category: trip }),
    row('2026-03-16', 300, 'transfer', { category: trip }),
    row('2026-03-16', -40, 'transfer', { category: trip }),
    row('2026-03-16', 25, 'spend', { category: trip }),
    row('2026-03-16', 11, 'spend', { category: 'zz-x', saving: trip }),
    row('2026-03-16', 13, 'spend', { category: trip, saving: trip }),
    row('2026-03-16', 99, 'planned', { category: trip }),
    row('2026-03-16', 60, 'income', { category: trip, currency: 'USD' }),
    row('2026-04-16', 1000, 'transfer', { category: trip }),
    row('2026-03-16', 80, 'transfer', { category: 'pot:zz-food' }),
    row('2026-03-16', 30, 'spend', { category: 'pot:zz-food' }),
    row('2026-02-16', 15, 'spend', { category: car, counted: false }),
  ]);
}

async function creates(t, as) {
  await t.send('POST', PATH, { body: { name: 'ZZ-new' }, status: 401 });
  for (const [body, status] of [
    [{ name: ' ZZ-New ' }, 201],
    [{ name: 'zz-new' }, 200],
    [{ name: 'ZZ-Дім', nameUk: ' Дім ' }, 201],
    [{ name: 'zz-дім', nameUk: 'Хата' }, 200],
    [{ name: 'ZZ-none', nameUk: null }, 201],
    [{ name: 'x'.repeat(52) }, 201],
    [{ name: 'savings:zz-twice' }],
    [{ name: 'pot' }],
    [{ name: '-' }],
    [{ name: 'not_counted' }],
  ]) {
    await t.send('POST', PATH, { as, body, status });
  }
  const wrong = [{}, { name: '' }, { name: ' ' }, { name: 'x'.repeat(53) }, { name: null }];
  const more = [{ name: 1 }, { name: 'x'.repeat(201) }, { name: 'ZZ-y', nameUk: 'ї'.repeat(61) }];
  for (const body of [...wrong, ...more, { name: 'ZZ-y', a: 1 }]) {
    await t.send('POST', PATH, { as, body, status: 400 });
  }
}

async function goals(t, as, other) {
  const good = { category: 'savings:ZZ-trip', currency: 'UAH', targetMinor: 500, dueOn: null };
  await t.send('PUT', GOALS, { body: good, status: 401 });
  for (const change of [
    {},
    { targetMinor: MAX, dueOn: '2027-01-31' },
    { currency: 'EUR', targetMinor: 1 },
    { category: 'pot:zz-food' },
  ]) {
    await t.send('PUT', GOALS, { as, body: { ...good, ...change }, status: 200 });
  }
  await t.send('PUT', GOALS, { as: other, body: good, status: 404 });
  await t.send('PUT', GOALS, { as, body: { ...good, category: 'zz-gone' }, status: 404 });
  const { dueOn, ...noDay } = good;
  const wrong = [
    ...[{}, noDay, { ...good, a: 1 }, { ...good, category: 'zz-x' }, { ...good, currency: 'GBP' }],
    ...[0, -5, 1.5, '5', null, MAX + 1].map((targetMinor) => ({ ...good, targetMinor })),
    ...['2026-02-30', 'x', '', 5].map((day) => ({ ...good, dueOn: day })),
    ...['uah', null].map((currency) => ({ ...good, currency })),
    ...[null, 5, 'x'.repeat(201)].map((category) => ({ ...good, category })),
    { ...good, category: 'zz-gone', dueOn: '2026-02-30' },
  ];
  for (const body of wrong) await t.send('PUT', GOALS, { as, body, status: 400 });
}

async function reads(t, as, other) {
  for (const day of ['2026-01-16', '2026-02-16', '2026-03-16', '2026-04-16', '1999-01-01']) {
    await t.send('GET', `${PATH}?period=${day}`, { as, status: 200 });
  }
  await t.send('GET', `${PATH}?period=2026-03-16`, { as: other, status: 200, name: 'of another' });
  await t.send('GET', `${PATH}?period=2026-03-16`, { status: 401 });
  for (const query of ['', '?period=', '?period=2026-02-30', '?period=2026-03-16&a=1']) {
    await t.send('GET', `${PATH}${query}`, { as, status: 400 });
  }
}

async function removes(t, as, other) {
  const good = `${GOALS}?category=savings%3Azz-TRIP&currency=UAH`;
  await t.send('DELETE', good, { status: 401 });
  await t.send('DELETE', good, { as: other, status: 204, name: 'remove the goal of another' });
  await t.send('GET', `${PATH}?period=2026-03-16`, { as, status: 200, name: 'the goal stays' });
  await t.send('DELETE', good, { as, status: 204 });
  await t.send('DELETE', good, { as, status: 204, name: 'remove no goal' });
  for (const query of ['', '?category=a', '?currency=UAH', '?category=a&currency=uah']) {
    await t.send('DELETE', `${GOALS}${query}`, { as, status: 400 });
  }
  await t.send('GET', `${PATH}?period=2026-03-16`, { as, status: 200, name: 'the goal is gone' });
}
