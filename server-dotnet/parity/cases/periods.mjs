import { PASSWORD, addUser } from '../data.mjs';

const LONG = 'ї'.repeat(61);

/** The currencies, the names, the periods and the start day. */
export async function periods(t) {
  await t.sql(...addUser('zz-period'));
  await t.sql(...addUser('zz-period-2'));
  const as = await t.signIn('zz-period', PASSWORD);
  const other = await t.signIn('zz-period-2', PASSWORD);
  await t.send('GET', '/api/currencies', { as, status: 200 });
  await t.send('GET', '/api/currencies', { status: 401 });
  await t.send('GET', '/api/currencies?a=1', { as });
  await names(t, as, other);
  await fill(t);
  await reads(t, as);
  await startDay(t, as);
}

async function names(t, as, other) {
  await t.send('GET', '/api/names', { status: 401 });
  await t.send('GET', '/api/names', { as, status: 200, name: 'no names yet' });
  for (const path of ['/api/categories', '/api/labels']) {
    await t.send('POST', path, { body: { name: 'ZZ-x' }, status: 401 });
    await t.send('PATCH', path, { body: { name: 'ZZ-x', nameUk: 'x' }, status: 401 });
    const added = [' ZZ-Car ', 'zz-car', 'ZZ-Ґава', 'zz-ґава', 'x'.repeat(60), '\u2003Б\ufeff'];
    for (const name of added) await t.send('POST', path, { as, body: { name } });
    await t.send('POST', path, { as: other, body: { name: 'ZZ-other' }, status: 201 });
    await t.send('POST', path, { as, body: { name: 'ZZ-Bus', nameUk: ' ЗЗ-Бус ' }, status: 201 });
    await t.send('POST', path, { as, body: { name: 'ZZ-None', nameUk: null }, status: 201 });
    const kept = ['-', 'Pot', 'SAVINGS', 'not_counted', 'Daily', 'Pot:ZZ-a', 'Savings:ZZ-b', 'İ'];
    for (const name of kept) await t.send('POST', path, { as, body: { name } });
    const wrong = [
      ...[
        {},
        { name: '' },
        { name: ' \u00a0' },
        { name: 'x'.repeat(61) },
        { name: 'x'.repeat(201) },
      ],
      ...[{ name: 5 }, { name: null }, { name: 'ZZ-w', a: 1 }, { nameUk: 'x' }],
      ...[
        { name: 'ZZ-w', nameUk: LONG },
        { name: 'ZZ-w', nameUk: 1 },
        { name: ' ', nameUk: LONG },
      ],
    ];
    for (const body of wrong) await t.send('POST', path, { as, body, status: 400 });
    const changed = [{ nameUk: ' Авто ' }, { nameUk: ' ' }, { nameUk: null }];
    for (const part of changed) {
      await t.send('PATCH', path, { as, body: { name: 'zz-CAR', ...part }, status: 200 });
    }
    const refused = [
      ...[{}, { name: 'ZZ-Car' }, { nameUk: 'x' }, { name: 'ZZ-Car', nameUk: LONG }],
      ...[
        { name: 'ZZ-Car', nameUk: 5 },
        { name: 'ZZ-Car', a: 1 },
        { name: 'ZZ-gone', nameUk: LONG },
      ],
    ];
    for (const body of refused) await t.send('PATCH', path, { as, body, status: 400 });
    for (const name of ['ZZ-other', 'ZZ-gone', '']) {
      await t.send('PATCH', path, { as, body: { name, nameUk: 'x' }, status: 404 });
    }
  }
  await icons(t, as);
  await t.send('GET', '/api/names', { as, status: 200, name: 'all names' });
}

async function icons(t, as) {
  const path = '/api/categories';
  const set = [
    { name: 'zz-car', icon: 'car-side' },
    { name: 'ZZ-Car', icon: 'a', nameUk: 'Авто' },
    { name: 'ZZ-Car', icon: null },
    { name: 'Income', nameUk: 'Дохід' },
    { name: 'APARTMENT', icon: 'home' },
  ];
  for (const body of set) await t.send('PATCH', path, { as, body, status: 200 });
  for (const icon of ['Car', '<svg>', '', 'a'.repeat(41), 'a\n', 7, false, ['a']]) {
    await t.send('PATCH', path, { as, body: { name: 'ZZ-Car', icon }, status: 400 });
  }
  await t.send('PATCH', path, { as, body: { name: 'ZZ-gone', icon: 'a' }, status: 404 });
  await t.send('PATCH', '/api/labels', { as, body: { name: 'ZZ-Car', icon: 'a' }, status: 400 });
}

/** Records of every direction in every kind of category, with days on both sides of a period. */
async function fill(t) {
  await t.sql(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction,
                          category_id, counted)
     SELECT c.user_id, d.day, p.period_start, p.period_end, 100 * c.place + 7 * d.place + v.place, v.currency,
            v.direction, c.id, v.place <> 6
       FROM (SELECT *, row_number() OVER (ORDER BY id) AS place FROM categories) AS c,
            unnest('{2026-11-20,2026-12-16,2027-01-31}'::date[]) WITH ORDINALITY AS d (day, place),
            (VALUES (1, 'UAH', 'spend'), (2, 'UAH', 'income'), (3, 'USD', 'transfer'), (4, 'EUR', 'planned'),
                    (5, 'UAH', 'carry_over'), (6, 'UAH', 'spend')) AS v (place, currency, direction),
            period_for(c.user_id, d.day) AS p
      ORDER BY c.id, d.place, v.place`,
  );
  await t.sql(
    `INSERT INTO records (user_id, period_start, period_end, amount_minor, currency, direction)
     SELECT id, '2026-11-16', '2026-12-15', 40, 'UAH', 'planned' FROM users WHERE username LIKE 'zz-period%'`,
  );
  await t.sql(
    `INSERT INTO record_tags (user_id, record_id, tag_id)
     SELECT r.user_id, r.id, g.id FROM records r JOIN categories c ON c.id = r.category_id
       JOIN tags g ON g.user_id = r.user_id AND lower(g.name) = lower(c.name)`,
  );
  await t.sql(
    `INSERT INTO balances (user_id, period_start, period_end, kind, label, amount_minor, currency)
     SELECT id, start::date, start::date + 30, kind, label, amount, 'UAH' FROM users,
            (VALUES ('2026-11-16', 'pot', 'ZZ-b', 1000), ('2026-11-16', 'pot', 'ZZ-a', -5),
                    ('2026-11-16', 'on_hand', NULL, 7), ('2020-01-16', 'pot', 'ZZ-c', 8))
            AS given (start, kind, label, amount) WHERE username LIKE 'zz-period%' ORDER BY id, amount`,
  );
  await t.sql(
    `INSERT INTO text_translations (user_id, original, uk)
     SELECT id, 'ZZ-a', 'Яблуко' FROM users WHERE username = 'zz-period'`,
  );
}

async function reads(t, as) {
  await t.send('GET', '/api/names', { as, status: 200, name: 'names in use' });
  for (const day of ['2026-12-07', '2026-12-16', '2020-01-20', '0001-01-20']) {
    await t.send('GET', `/api/periods?today=${day}`, { as, status: 200 });
  }
  for (const query of ['', '?today=', '?today=2026-02-30', '?today=x', '?today=2026-12-07&x=1']) {
    await t.send('GET', `/api/periods${query}`, { as, status: 400 });
  }
  await t.send('GET', '/api/periods?today=2026-12-07', { status: 401 });
  for (const list of ['categories', 'balances']) {
    for (const start of ['2026-11-16', '2026-12-16', '2020-01-16', '1999-01-01']) {
      await t.send('GET', `/api/periods/${start}/${list}`, { as, status: 200 });
    }
    for (const start of ['2026-02-30', 'x', '2026-1-1', '2026-11-16%20']) {
      await t.send('GET', `/api/periods/${start}/${list}`, { as, status: 400 });
    }
    await t.send('GET', `/api/periods/2026-11-16/${list}`, { status: 401 });
  }
  await t.send('GET', '/api/periods/2026-11-16', { as, status: 404 });
}

async function startDay(t, as) {
  const path = '/api/settings';
  await t.send('GET', path, { status: 401 });
  await t.send('PUT', path, { body: { periodStartDay: 1 }, status: 401 });
  await t.send('GET', path, { as, status: 200 });
  for (const day of [29, 0, -1, '16', 16.5, null, {}]) {
    await t.send('PUT', path, { as, body: { periodStartDay: day }, status: 400 });
  }
  for (const body of [{}, { periodStartDay: 1, a: 1 }]) {
    await t.send('PUT', path, { as, body, status: 400 });
  }
  for (const day of [1, 28, 28, 16]) {
    await t.send('PUT', path, { as, body: { periodStartDay: day }, status: 200 });
    await t.send('GET', '/api/periods?today=2026-12-07', { as, status: 200 });
  }
  await t.send('GET', path, { as, status: 200 });
}
