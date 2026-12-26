import { PASSWORD, addUser } from '../data.mjs';
import { addCategories, addRecords } from './rows.mjs';

const PATH = '/api/bills';
const LIST = `${PATH}?period=2026-03-16&today=2026-03-20`;

/** The bills of a period, their payment and its undo. */
export async function bills(t) {
  await t.sql(...addUser('zz-payer'));
  await t.sql(...addUser('zz-payer-2'));
  const as = await t.signIn('zz-payer', PASSWORD);
  const other = await t.signIn('zz-payer-2', PASSWORD);
  await t.send('GET', LIST, { as, status: 200, name: 'no bills' });
  const ids = await fill(t);
  await reads(t, as, other);
  await pays(t, as, other, ids);
  await undoes(t, as, other, ids);
}

async function fill(t) {
  const names = [
    'mandatory',
    'planned',
    'subscriptions',
    'zz-food',
    'savings:zz-a',
    'savings:zz-b',
  ];
  await addCategories(t, 'zz-payer', names);
  const bill = (category, more) => ({
    ...{ start: '2026-03-16', amount: 1000, direction: 'planned', category },
    ...more,
  });
  const ids = await addRecords(t, 'zz-payer', [
    bill('mandatory', { day: '2026-03-19', note: 'ZZ-rent' }),
    bill('planned', { day: '2026-03-20' }),
    bill('subscriptions', { amount: 77, currency: 'USD' }),
    bill('zz-food', { day: '2026-04-01' }),
    bill('mandatory', { direction: 'spend', day: '2026-03-17' }),
    bill('mandatory', { direction: 'transfer', day: '2026-03-18' }),
    bill('zz-food', { direction: 'spend', day: '2026-03-18' }),
    bill('zz-food', { direction: 'spend', paid: '2026-03-18' }),
    bill('savings:zz-a', { day: '2026-03-25' }),
    bill('mandatory', { start: '2026-02-16' }),
    bill(null, { direction: 'income' }),
    bill(null),
  ]);
  const [storage, foreign] = await t.sql(
    `INSERT INTO storages (user_id, name, kind)
     SELECT id, 'ZZ-card', 'other' FROM users WHERE username LIKE 'zz-payer%' ORDER BY id RETURNING id`,
  );
  await t.sql(
    `INSERT INTO text_translations (user_id, original, uk)
     SELECT id, 'ZZ-rent', 'Оренда' FROM users WHERE username = 'zz-payer'`,
  );
  return { ids, storageId: Number(storage.id), foreignId: Number(foreign.id) };
}

async function reads(t, as, other) {
  for (const today of ['2026-03-01', '2026-03-19', '2026-03-20', '2026-04-16', '9999-12-31']) {
    await t.send('GET', `${PATH}?period=2026-03-16&today=${today}`, { as, status: 200 });
  }
  await t.send('GET', `${PATH}?period=2026-02-16&today=2026-03-20`, { as, status: 200 });
  await t.send('GET', LIST, { as: other, status: 200, name: 'bills of another' });
  await t.send('GET', LIST, { status: 401 });
  for (const query of [
    ...['', 'period=2026-03-16', 'today=2026-03-20', 'period=2026-02-30&today=2026-03-20'],
    ...[
      'period=2026-03-16&today=2026-02-30',
      'period=x&today=y',
      'period=2026-02-30&today=0000-01-01',
    ],
  ]) {
    await t.send('GET', `${PATH}?${query}`, { as, status: 400 });
  }
  await t.send('GET', `${LIST}&a=1`, { as, status: 400 });
}

async function pays(t, as, other, { ids, storageId, foreignId }) {
  const [rent, planned, abroad, food, spent, , plain, , inSaving] = ids;
  const paidOn = '2026-03-21';
  const pay = (id, body, status, who = as) =>
    t.send('PUT', `${PATH}/${id}/paid`, { as: who, body, status });
  await t.send('PUT', `${PATH}/${rent}/paid`, { body: { paidOn }, status: 401 });
  await pay(rent, { paidOn }, 404, other);
  for (const body of [
    ...[{}, { paidOn: '2026-02-30' }, { paidOn: null }, { paidOn, a: 1 }, { paidOn, storageId: 0 }],
    ...[
      { paidOn, storageId: null },
      { paidOn, storageId: '1' },
      { paidOn, saving: 5 },
    ],
    ...[
      { paidOn, saving: '' },
      { paidOn, saving: 'x'.repeat(61) },
      { paidOn, saving: ' ' },
    ],
    ...[
      { paidOn, storageId: foreignId },
      { paidOn, saving: 'zz-food' },
    ],
    ...[
      { paidOn, saving: 'savings:zz-gone' },
      { paidOn, storageId, saving: 'savings:zz-a' },
    ],
  ]) {
    await pay(rent, body, 400);
  }
  await pay(rent, { paidOn, storageId }, 200);
  await pay(rent, { paidOn: '2026-03-22' }, 200);
  await pay(planned, { paidOn, saving: 'Savings:ZZ-A' }, 200);
  await pay(abroad, { paidOn, saving: null }, 200);
  await pay(food, { paidOn: '2027-01-01' }, 200);
  await pay(inSaving, { paidOn, saving: 'savings:zz-b' }, 400);
  await pay(inSaving, { paidOn, saving: 'savings:zz-a' }, 200);
  await pay(spent, { paidOn }, 409);
  await pay(plain, { paidOn }, 409);
  for (const id of ['0', 'x', '01', '1234567890123456']) await pay(id, { paidOn }, 400);
  await pay(999_999_999, { paidOn }, 404);
  await t.send('GET', LIST, { as, status: 200, name: 'bills after the payments' });
}

async function undoes(t, as, other, { ids }) {
  const [rent, planned, , , spent] = ids;
  const undo = (id, status, query = '?today=2026-03-20', who = as) =>
    t.send('DELETE', `${PATH}/${id}/paid${query}`, { as: who, status });
  await t.send('DELETE', `${PATH}/${rent}/paid?today=2026-03-20`, { status: 401 });
  await undo(rent, 404, undefined, other);
  for (const query of ['', '?today=', '?today=2026-02-30', '?today=2026-03-20&a=1']) {
    await undo(rent, 400, query);
  }
  await undo(rent, 200);
  await undo(rent, 200);
  await undo(planned, 200, '?today=2026-03-21');
  await undo(spent, 409);
  await undo('x', 400);
  await undo(999_999_999, 404);
  await t.send('GET', LIST, { as, status: 200, name: 'bills after the undo' });
}
