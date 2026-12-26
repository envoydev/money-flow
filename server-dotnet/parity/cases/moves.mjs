import { PASSWORD, addUser } from '../data.mjs';

const PATH = '/api/moves';
const MAX = 999_999_999_999_999;

/** Money moved between two accounts of a user. */
export async function moves(t) {
  await t.sql(...addUser('zz-move'));
  await t.sql(...addUser('zz-move-2'));
  const as = await t.signIn('zz-move', PASSWORD);
  const ids = await t.sql(
    `INSERT INTO storages (user_id, name, kind)
     SELECT u.id, given.name, 'other' FROM users AS u,
            (VALUES (1, 'zz-move', 'ZZ-a'), (2, 'zz-move', 'ZZ-b'), (3, 'zz-move-2', 'ZZ-c'))
            AS given (place, username, name)
      WHERE u.username = given.username ORDER BY given.place RETURNING id`,
  );
  const [first, second, foreign] = ids.map(({ id }) => Number(id));
  const side = (storageId, amountMinor = 500, currency = 'UAH') => ({
    storageId,
    amountMinor,
    currency,
  });
  const good = { occurredOn: '2026-03-10', from: side(first), to: side(second) };
  await t.send('POST', PATH, { body: good, status: 401 });
  await created(t, as, good, side);
  await refused(t, as, good, side, { first, second, foreign });
  await t.send('GET', '/api/storages', { as, status: 200, name: 'balances after the moves' });
  await t.send('GET', PATH, { as, status: 404 });
}

async function created(t, as, good, side) {
  const { from, to } = good;
  for (const change of [
    {},
    { from: side(from.storageId, 4100), to: side(from.storageId, 100, 'USD') },
    { from: side(from.storageId, MAX), to: side(to.storageId, 1, 'EUR') },
    { occurredOn: '0001-01-16' },
    { occurredOn: '9999-11-30' },
  ]) {
    await t.send('POST', PATH, { as, body: { ...good, ...change }, status: 201 });
  }
}

async function refused(t, as, good, side, { first, second, foreign }) {
  const wrong = [
    ...[{}, { from: good.from, to: good.to }, { ...good, from: undefined }, { ...good, a: 1 }],
    ...['2026-02-30', '2026-3-1', '', null, 5].map((occurredOn) => ({ ...good, occurredOn })),
    ...[0, -1, 1.5, '500', MAX + 1, null].map((minor) => ({ ...good, to: side(second, minor) })),
    ...[0, -1, 'x', MAX + 1].map((id) => ({ ...good, from: side(id) })),
    ...['uah', 'UAHX', '', null].map((currency) => ({ ...good, to: side(second, 5, currency) })),
    { ...good, to: { storageId: second, amountMinor: 5 } },
    { ...good, to: { ...side(second), a: 1 } },
    { ...good, to: [side(second)] },
    { ...good, to: side(first) },
    { ...good, to: side(foreign) },
    { ...good, from: side(foreign) },
    { ...good, to: side(MAX) },
    { ...good, to: side(second, 5, 'GBP') },
    { ...good, to: side(foreign, 5, 'GBP') },
    { ...good, occurredOn: '2026-02-30', to: side(first) },
  ];
  for (const body of wrong) await t.send('POST', PATH, { as, body, status: 400 });
}
