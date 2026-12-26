import { PASSWORD, addUser } from '../data.mjs';

const PATH = '/api/storages';
const MAX = 999_999_999_999_999;

/** The accounts with every rule that moves a balance. */
export async function storages(t) {
  await t.sql(...addUser('zz-store'));
  await t.sql(...addUser('zz-store-2'));
  const as = await t.signIn('zz-store', PASSWORD);
  const other = await t.signIn('zz-store-2', PASSWORD);
  await creates(t, as);
  await changes(t, as, other);
  await balances(t, other);
  await fills(t, other);
}

async function creates(t, as) {
  const openings = [
    { currency: 'USD', amountMinor: -50_000 },
    { currency: 'UAH', amountMinor: MAX },
  ];
  await t.send('GET', PATH, { status: 401 });
  await t.send('POST', PATH, { body: {}, status: 401 });
  await t.send('POST', PATH, {
    as,
    body: { name: ' Ґанок ', kind: 'vault', openings },
    status: 201,
  });
  await t.send('POST', PATH, { as, body: { name: 'Ґанок', kind: 'other' }, status: 409 });
  await t.send('POST', PATH, { as, body: { name: 'ґанок', kind: 'other' }, status: 201 });
  await t.send('POST', PATH, { as, body: { name: 'x'.repeat(100), kind: 'savings' }, status: 201 });
  const good = { name: 'ZZ-new', kind: 'wallet' };
  const opening = (currency, amountMinor) => ({ ...good, openings: [{ currency, amountMinor }] });
  const wrong = [
    ...[
      {},
      { kind: 'wallet' },
      { name: 'ZZ-new' },
      { ...good, kind: 'piggy' },
      { ...good, name: 1 },
    ],
    ...[
      { ...good, name: ' \u00a0' },
      { ...good, name: 'x'.repeat(101) },
      { ...good, extra: 1 },
    ],
    ...[
      { ...good, name: 'x'.repeat(1001) },
      { ...good, name: null },
      { ...good, openings: null },
    ],
    ...[opening('UAH', 0), opening('UAH', MAX + 1), opening('UAH', 1.5), opening('UAH', '5')],
    ...[opening('uah', 1), opening('GBP', 1), opening('UAHX', 1), opening(1, 1)],
    { ...good, openings: [{ currency: 'UAH' }] },
    { ...good, openings: [{ currency: 'UAH', amountMinor: 1, a: 1 }] },
    { ...good, openings: Array.from({ length: 11 }, () => ({ currency: 'UAH', amountMinor: 1 })) },
    { ...good, openings: Array.from({ length: 2 }, () => ({ currency: 'UAH', amountMinor: 1 })) },
    { ...good, name: ' ', openings: Array(2).fill({ currency: 'UAH', amountMinor: 1 }) },
    { ...good, name: ' ', kind: 'piggy' },
  ];
  for (const body of wrong) await t.send('POST', PATH, { as, body, status: 400 });
  await t.send('POST', PATH, {
    as,
    body: '{"name":"ZZ-e","kind":"other","openings":[{"currency":"EUR","amountMinor":1.50e2}]}',
    status: 201,
  });
  await t.send('POST', PATH, { as, body: { name: 'A\u0000b', kind: 'other' } });
  await t.send('POST', PATH, { as, body: '{"name":"\\ud800","kind":"other"}' });
  await t.send('GET', PATH, { as, status: 200 });
}

async function changes(t, as, other) {
  const [{ id }] = await t.sql(`SELECT min(id) AS id FROM storages`);
  const one = `${PATH}/${id}`;
  for (const body of [{ name: 'ZZ-b' }, { archived: true }, { archived: true, name: 'ZZ-c' }]) {
    await t.send('PATCH', one, { as, body, status: 204 });
    await t.send('GET', PATH, { as, status: 200 });
  }
  await t.send('PATCH', one, { as, body: { archived: false }, status: 204 });
  await t.send('PATCH', one, { as, body: { name: 'ґанок' }, status: 409 });
  await t.send('PATCH', one, { as: other, body: { name: 'ZZ-d' }, status: 404 });
  await t.send('PATCH', one, { body: { name: 'ZZ-d' }, status: 401 });
  const wrong = [
    {},
    { name: '' },
    { name: null },
    { archived: 1 },
    { archived: null },
    { kind: 'other' },
  ];
  for (const body of wrong) await t.send('PATCH', one, { as, body, status: 400 });
  for (const bad of ['0', '01', '-1', 'x', '1.0', '1234567890123456']) {
    await t.send('PATCH', `${PATH}/${bad}`, { as, body: { name: 'ZZ-d' }, status: 400 });
    await t.send('DELETE', `${PATH}/${bad}`, { as, status: 400 });
  }
  await t.send('PATCH', `${PATH}/x`, { as, body: {}, status: 400, name: 'a wrong id and body' });
  await t.send('DELETE', `${PATH}/999999999999999`, { as, status: 404 });
  await t.send('DELETE', one, { as: other, status: 404 });
  await t.send('DELETE', one, { status: 401 });
  await t.send('DELETE', one, { as, status: 204 });
  await t.send('PUT', `${one}/balance`, { as, body: {}, status: 404 });
}

/** Three accounts: one of the bank, one that the user counted, and the wallet. */
async function balances(t, as) {
  const [{ user_id: user }] = await t.sql(
    `INSERT INTO storages (user_id, name, kind, bank_key)
     SELECT users.id, given.name, given.kind, given.key FROM users,
            (VALUES ('Bank', 'bank_account', 'zz-bank'), ('Counted', 'vault', NULL),
                    ('Undated', 'other', NULL), ('Wallet', 'wallet', 'cash'))
            AS given (name, kind, key)
      WHERE username = 'zz-store-2' RETURNING user_id`,
  );
  await t.sql(
    `INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor, as_of, from_bank)
     SELECT $1, s.id, 'UAH', 10000, CASE WHEN s.name <> 'Undated' THEN '2026-03-10'::date END,
            s.name IN ('Bank', 'Wallet')
       FROM storages s WHERE s.user_id = $1`,
    [user],
  );
  await t.sql(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction,
                          storage_id, storage_basis, paid_on)
     SELECT $1, day, '2026-01-01', '2026-12-31', amount, currency, direction, s.id, basis, paid
       FROM storages s,
            (VALUES ('2026-03-09'::date, 1, 'UAH', 'spend', NULL, NULL::date),
                    ('2026-03-10', 20, 'UAH', 'spend', NULL, NULL),
                    ('2026-03-11', 300, 'UAH', 'income', NULL, NULL),
                    ('2026-03-12', 4000, 'UAH', 'transfer', NULL, NULL),
                    ('2026-03-01', 50000, 'UAH', 'spend', NULL, '2026-03-11'),
                    ('2026-03-11', 600000, 'UAH', 'spend', 'guess', NULL),
                    ('2026-03-11', 7, 'USD', 'spend', NULL, NULL))
            AS given (day, amount, currency, direction, basis, paid)
      WHERE s.user_id = $1`,
    [user],
  );
  await moveCash(t, user);
  await t.send('GET', PATH, { as, status: 200, name: 'all balances' });
  for (const day of [
    '2026-03-09',
    '2026-03-10',
    '2026-03-11',
    '2026-03-12',
    '0001-01-01',
    '9999-12-31',
  ]) {
    await t.send('GET', `${PATH}?today=${day}`, { as, status: 200 });
  }
  for (const day of ['2026-02-30', '0000-01-01', '2026-3-1', '', '2026-03-10&today=2026-03-11']) {
    await t.send('GET', `${PATH}?today=${day}`, { as, status: 400 });
  }
  await t.send('GET', `${PATH}?day=2026-03-10`, { as, status: 400 });
  const [{ id }] = await t.sql(`SELECT min(storage_id) AS id FROM records`);
  await t.send('DELETE', `${PATH}/${id}`, { as, status: 409 });
}

/** Cash that the user moved between the bank and the wallet, on the day of the amounts and after it. */
async function moveCash(t, user) {
  for (const day of ['2026-03-10', '2026-03-11']) {
    const [{ id }] = await t.sql('INSERT INTO moves (user_id) VALUES ($1) RETURNING id', [user]);
    await t.sql(
      `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction,
                            storage_id, move_id, counted)
       SELECT $1, $2::date, '2026-01-01', '2026-12-31',
              CASE s.name WHEN 'Bank' THEN -1000000 ELSE 1000000 END, 'UAH', 'transfer', s.id, $3, FALSE
         FROM storages s WHERE s.user_id = $1 AND s.name IN ('Bank', 'Wallet') ORDER BY s.id`,
      [user, day, id],
    );
  }
}

async function fills(t, as) {
  await t.sql(
    `INSERT INTO storages (user_id, name, kind)
     SELECT id, 'ZZ-' || n, 'other' FROM users, generate_series(1, 96) AS n WHERE username = 'zz-store-2'`,
  );
  await t.send('POST', PATH, { as, body: { name: 'ZZ-more', kind: 'other' }, status: 400 });
}
