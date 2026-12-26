import { PASSWORD, addUser } from '../data.mjs';
import { addCategories, addRecords } from './rows.mjs';

const PATH = '/api/budget';
const PLANS = '/api/budget/plans';
const COPY = '/api/budget/plans/copy';
const MAX = 999_999_999_999_999;

/** The month budget: the plans, what was spent, and the period of a month. */
export async function budget(t) {
  await t.sql(...addUser('zz-planner'));
  await t.sql(...addUser('zz-planner-2'));
  const as = await t.signIn('zz-planner', PASSWORD);
  const other = await t.signIn('zz-planner-2', PASSWORD);
  await t.send('POST', COPY, { as, body: { month: '2026-03' }, status: 200, name: 'copy nothing' });
  await fill(t);
  await reads(t, as, other, 'before the plans');
  await plans(t, as, other);
  await reads(t, as, other, 'after the plans');
  await copies(t, as, other);
}

/** Names in every order rule: the sheet lists, the own ones in two alphabets, savings and pots. */
async function fill(t) {
  const names = [
    ...['zz-b', 'ZZ-a', 'zz-Ґава', 'zz-їжа', 'zz-яблуко', 'zz-10', 'zz-9', 'zz é', 'zz-e'],
    ...['daily', 'mandatory', 'personal', 'subscriptions', 'planned', 'apartment'],
    ...['savings:zz-s', 'pot:zz-p', 'pot', 'income'],
  ];
  await addCategories(t, 'zz-planner', names);
  const spends = names.flatMap((category, place) => [
    { start: '2026-03-16', amount: 100 + place, category },
    { start: '2026-03-16', amount: 5, category, currency: 'EUR' },
  ]);
  await addRecords(t, 'zz-planner', [
    ...spends,
    { start: '2026-03-16', amount: 50 },
    { start: '2026-03-16', amount: 60, category: 'zz-b', counted: false },
    { start: '2026-03-16', amount: 70, category: 'zz-b', direction: 'planned' },
    { start: '2026-03-16', amount: 80, category: 'zz-b', direction: 'income' },
    { start: '2026-02-16', amount: 90, category: 'zz-b' },
  ]);
  await t.sql(
    `INSERT INTO balances (user_id, period_start, period_end, kind, amount_minor, currency)
     SELECT id, start::date, stop::date, 'on_hand', 1, 'UAH' FROM users,
            (VALUES ('2025-07-10', '2025-08-20'), ('2025-07-12', '2025-08-01'), ('2025-07-10', '2025-08-12'))
            AS given (start, stop) WHERE username = 'zz-planner'`,
  );
}

async function reads(t, as, other, when) {
  for (const query of [
    ...['month=2026-03', 'month=2026-02', 'month=2025-07', 'month=2025-08', 'month=0001-01'],
    ...['day=2026-03-16', 'day=2026-03-15', 'day=2025-07-31', 'day=9999-11-01', 'month=9999-11'],
  ]) {
    await t.send('GET', `${PATH}?${query}`, { as, status: 200, name: `${query} ${when}` });
  }
  await t.send('GET', `${PATH}?month=2026-03`, { as: other, status: 200, name: 'of another' });
  await t.send('GET', `${PATH}?month=2026-03`, { status: 401 });
  for (const query of [
    ...['', 'month=2026-13', 'month=0000-01', 'month=2026-3', 'month=', 'day=2026-02-30', 'day=x'],
    ...['month=2026-03&day=2026-03-16', 'month=2026-03&a=1', 'month=2026-03&day=2026-02-30'],
  ]) {
    await t.send('GET', `${PATH}?${query}`, { as, status: 400 });
  }
}

async function plans(t, as, other) {
  const good = { month: '2026-03', category: 'zz-b', currency: 'UAH', amountMinor: 5000 };
  await t.send('PUT', PLANS, { body: good, status: 401 });
  for (const change of [
    ...[{}, { amountMinor: 6000 }, { category: 'ZZ-B', currency: 'EUR' }, { amountMinor: MAX }],
    ...[{ category: ' zz-new ' }, { category: 'zz-new', amountMinor: 0 }, { category: 'daily' }],
    ...[
      { category: 'zz-gone', amountMinor: 0 },
      { category: 'pot:zz-q', amountMinor: 0 },
    ],
    ...[
      { month: '2026-02', category: 'zz-їжа' },
      { category: 'zz-їжа', currency: 'USD' },
    ],
    { month: '2025-08', category: 'savings:zz-s' },
  ]) {
    await t.send('PUT', PLANS, { as, body: { ...good, ...change }, status: 200 });
  }
  await t.send('PUT', PLANS, { as: other, body: good, status: 200, name: 'a plan of another' });
  const wrong = [
    ...[{}, { ...good, a: 1 }, { ...good, currency: 'GBP' }, { ...good, currency: 'uah' }],
    ...[-1, 1.5, '5', null, MAX + 1].map((amountMinor) => ({ ...good, amountMinor })),
    ...['2026-13', '0000-01', '2026-3', null].map((month) => ({ ...good, month })),
    ...['', ' ', 'x'.repeat(61), 'x'.repeat(201), '-', null].map((category) => ({
      ...good,
      category,
    })),
    { ...good, category: ' ', currency: 'GBP' },
  ];
  for (const body of wrong) await t.send('PUT', PLANS, { as, body, status: 400 });
}

async function copies(t, as, other) {
  await t.send('POST', COPY, { body: { month: '2026-04' }, status: 401 });
  for (const month of ['2026-04', '2026-04', '2026-03', '2025-01', '2027-01']) {
    await t.send('POST', COPY, { as, body: { month }, status: 200 });
  }
  await t.send('POST', COPY, { as: other, body: { month: '2026-05' }, status: 200 });
  for (const body of [{}, { month: '2026-13' }, { month: null }, { month: '2026-04', a: 1 }]) {
    await t.send('POST', COPY, { as, body, status: 400 });
  }
}
