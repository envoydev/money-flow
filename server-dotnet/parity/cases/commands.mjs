import {
  aPaidFrom,
  aRecord,
  aTotal,
  anExtraction,
  writeExtraction,
} from '../../../server/test/extraction.ts';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { cheapHash } from '../data.mjs';
import { twice } from '../programs.mjs';

const FIRST = 'invented first words 1';
const SECOND = 'invented second words 2';
const NO_LOGIN = { PGPASSWORD: null };
const NO_SERVER = { PGPORT: '1' };

async function migrated({ run, sql }) {
  await run('migrate', [], { exit: 0 });
  for (const name of ['zz-alice', 'zz-bob']) {
    await sql('INSERT INTO users (name, username, password_hash) VALUES ($1, $1, $2)', [
      name,
      'scrypt$10$8$1$ZZ$ZZ',
    ]);
  }
}

/** What every command says with no settings, and when nothing listens at the port. */
async function withoutDatabase({ run }, name, args, options = {}) {
  await run(name, args, { ...options, changes: NO_LOGIN, about: 'no password set', exit: 1 });
  if (options.keys === undefined) {
    await run(name, args, { changes: NO_SERVER, about: 'no server', exit: 1 });
  }
}

export async function user(session) {
  const { run, sql } = session;
  await run('migrate', [], { exit: 0 });
  await run('migrate', [], { exit: 0, about: 'again' });
  for (const args of [
    [],
    ['ab'],
    ['zz alice'],
    ['zz-one', 'zz-two'],
    ['ЗЗ-ім’я'],
    ['a'.repeat(33)],
  ]) {
    await run('user:add', args, { keys: [], exit: 1 });
    await run('user:password', args, { keys: [], exit: 1 });
  }
  await run('user:add', ['  ZZ-Alice '], { keys: twice(FIRST), exit: 0 });
  await run('user:add', ['zz-bob'], { keys: twice(`${FIRST}xy\\x7f\\b`, FIRST), exit: 0 });
  await run('user:add', ['zz-kyiv'], { keys: twice('пароль з літер 1'), exit: 0 });
  const refused = [
    ['taken', twice(FIRST), 'user:add'],
    ['short', twice('eleven char')],
    ['short by letters of two bytes', twice('парольпарол')],
    ['empty', twice('')],
    ['long', twice('z'.repeat(1025))],
    ['not the same', twice(FIRST, SECOND)],
    ['short and not the same', twice('zz', 'yy')],
  ];
  for (const [about, keys, only] of refused) {
    await run('user:add', ['zz-alice'], { keys, about, exit: 1 });
    if (only === undefined) await run('user:password', ['zz-alice'], { keys, about, exit: 1 });
  }
  for (const name of ['user:add', 'user:password']) {
    await run(name, ['zz-alice'], { keys: ['zz\\x03'], about: 'Ctrl+C', onlyCode: true, exit: 1 });
    await run(name, ['zz-alice'], { input: `${FIRST}\n${FIRST}\n`, about: 'a pipe', exit: 1 });
    await run(name, ['zz-alice'], {
      keys: twice(FIRST),
      changes: NO_SERVER,
      onlyCode: true,
      exit: 1,
    });
    await withoutDatabase(session, name, ['zz-alice'], { keys: [], onlyCode: true });
  }

  await sql(`INSERT INTO sessions (user_id, token_hash, xsrf_hash, expires_at)
             SELECT u.id, sha256((u.username || n)::bytea), sha256('zz'), now() + interval '1 day'
               FROM users AS u, generate_series(1, 2) AS n`);
  await sql(`INSERT INTO user_emails (user_id, email, confirmed_at)
             SELECT id, username || '@example.test', now() FROM users WHERE username <> 'zz-kyiv'`);
  await run('user:password', ['zz-nobody'], { keys: twice(SECOND), exit: 1 });
  await run('user:password', ['ZZ-ALICE'], { keys: twice(SECOND), exit: 0 });
  await run('user:password', ['zz-alice'], { keys: twice(SECOND), about: 'again', exit: 0 });
  await run('user:password', ['zz-kyiv'], { keys: twice(SECOND), exit: 0 });
}

export async function texts(session) {
  const { run, sql, write } = session;
  const name = 'texts:translate';
  await migrated(session);
  await sql(`INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label)
             SELECT u.id, '2026-03-20', '2026-03-16', '2026-04-15', 700, 'UAH', 'spend', t.label
               FROM users AS u, unnest(ARRAY['ЗЗ-хлеб', 'ЗЗ-свет ', 'ЗЗ-хлеб', 'zz-latin', 'ЗЗ-сыр']) AS t (label)`);
  for (const args of [
    [],
    ['zz-alice'],
    ['zz-alice', '{}/a.json', '--force'],
    ['zz-alice', '{}/a.json', 'x'],
    ['--dry-run', 'zz-alice'],
  ]) {
    await run(name, args, { exit: 1 });
  }
  const bread = { original: 'ЗЗ-хлеб', uk: 'ЗЗ-хліб' };
  write('a.json', [bread, { original: 'ЗЗ-свет ', uk: 'ЗЗ-світло' }]);
  write('b.json', [
    { ...bread, uk: 'ЗЗ-хлібина' },
    { original: 'ЗЗ-інше', uk: 'ЗЗ-інше' },
  ]);
  await run(name, ['zz-alice', '{}/a.json', '--dry-run'], { exit: 0 });
  await run(name, ['--dry-run', 'zz-alice', '{}/a.json'], { about: 'the flag first' });
  await run(name, ['ZZ-Alice', '{}/a.json'], { exit: 0 });
  await run(name, ['zz-alice', '{}/a.json'], { about: 'again', exit: 0 });
  await run(name, ['zz-alice', '{}/b.json'], { exit: 0 });
  await run(name, ['zz-bob', '{}/b.json'], { exit: 0 });
  await run(name, ['zz-nobody', '{}/a.json'], { exit: 1 });
  await run(name, ['zz-alice', '{}/none.json'], { exit: 1 });
  await run(name, ['zz-alice', '{}'], { about: 'a folder', exit: 1 });
  const wrong = {
    'no JSON': '{ЗЗ',
    'an empty file': '',
    'an object': { original: 'ЗЗ' },
    'an empty list': [],
    null: 'null',
    'a text in the list': [bread, 'ЗЗ'],
    'null in the list': [null],
    'a list in the list': [[]],
    'no uk': [bread, { original: 'ЗЗ-сыр' }],
    'a long uk': [{ original: 'ЗЗ', uk: 'х'.repeat(201) }],
    'a blank uk': [{ original: 'ЗЗ', uk: ' ' }],
    'a line in uk': [{ original: 'ЗЗ', uk: 'ЗЗ\nЗЗ' }],
    'an empty original': [{ original: '', uk: 'ЗЗ' }],
    'a long original': [{ original: 'х'.repeat(501), uk: 'ЗЗ' }],
    'a zero character': [{ original: 'ЗЗ\u0000', uk: 'ЗЗ' }],
    'half a letter': '[{"original":"ЗЗ","uk":"ЗЗ\\ud800"}]',
    'the same original': [bread, bread],
    'another field': [{ ...bread, more: 1 }],
    'a byte order mark': `\ufeff${JSON.stringify([bread])}`,
  };
  for (const [about, content] of Object.entries(wrong)) {
    write('c.json', content);
    await run(name, ['zz-alice', '{}/c.json'], { about });
  }
  await withoutDatabase(session, name, ['zz-alice', '{}/a.json']);
}

export async function bank(session) {
  const { run, sql, write } = session;
  const name = 'bank:add';
  await migrated(session);
  const payment = (bankRef, change = {}) => ({
    bankRef,
    day: '2025-03-10',
    amountMinor: 4321,
    currency: 'UAH',
    direction: 'spend',
    note: 'ZZ-shop',
    labels: ['ZZ-Food', 'ZZ-Kin'],
    ...change,
  });
  for (const args of [[], ['zz-alice'], ['zz-alice', '{}/a.json', '--force']]) {
    await run(name, args, { exit: 1 });
  }
  write('a.json', [
    payment('zz-1'),
    payment('zz-2', { day: '2025-04-02', note: null, labels: ['zz-food'] }),
    payment('zz-3', { direction: 'income', currency: 'USD', labels: ['ZZ-Work'] }),
    payment('zz-4', { note: '  ZZ  ', labels: [' ZZ-Food ', 'ZZ-FOOD'] }),
  ]);
  await run(name, ['zz-alice', '{}/a.json', '--dry-run'], { exit: 0 });
  await run(name, ['zz-alice', '{}/a.json']);
  await run(name, ['zz-alice', '{}/a.json'], { about: 'again' });
  await run(name, ['zz-bob', '{}/a.json', '--dry-run', '--keep-both']);
  await run(name, ['zz-bob', '{}/a.json']);
  await sql(`INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label)
             SELECT id, '2025-05-08', '2025-04-16', '2025-05-15', 10100, 'UAH', 'spend', 'ZZ-typed' FROM users`);
  write('b.json', [
    payment('zz-5', { day: '2025-05-10', amountMinor: 10_040 }),
    payment('zz-6', { day: '2025-05-11', amountMinor: 10_100 }),
    payment('zz-7', { day: '2025-05-10', amountMinor: 10_000 }),
    payment('zz-8', { day: '2025-05-10', amountMinor: 9_999 }),
  ]);
  await run(name, ['zz-alice', '{}/b.json', '--dry-run']);
  await run(name, ['zz-alice', '{}/b.json']);
  await run(name, ['zz-alice', '{}/b.json', '--keep-both']);
  await run(name, ['zz-nobody', '{}/a.json'], { exit: 1 });
  await run(name, ['zz-alice', '{}/none.json'], { exit: 1 });
  const wrong = [
    { day: '2025-02-30' },
    { day: 20250310 },
    { amountMinor: 1.5 },
    { amountMinor: 0 },
    { amountMinor: '4321' },
    { amountMinor: 1e15 },
    { amountMinor: 9007199254740993 },
    { currency: 'GBP' },
    { direction: 'transfer' },
    { note: 'Z'.repeat(201) },
    { note: 7 },
    { note: '' },
    { note: 'ZZ\u0000' },
    { labels: [] },
    { labels: ['not_counted'] },
    { labels: ['Z'.repeat(61)] },
    { labels: [' '] },
    { labels: Array.from({ length: 11 }, (_, at) => `ZZ-${at}`) },
    { labels: 'ZZ' },
    { bankRef: 'zz-9' },
    { bankRef: '' },
    { bankRef: null },
    { bankRef: 'z'.repeat(201) },
    { more: 1 },
  ];
  for (const change of wrong) {
    write('c.json', [payment('zz-9'), payment('zz-10', change)]);
    await run(name, ['zz-alice', '{}/c.json', '--dry-run'], {
      about: JSON.stringify(change).slice(0, 60),
    });
  }
  for (const content of ['{ZZ', '', {}, [], [null], ['ZZ'], [[]]]) {
    write('c.json', content);
    await run(name, ['zz-alice', '{}/c.json'], { about: JSON.stringify(content) });
  }
  await withoutDatabase(session, name, ['zz-alice', '{}/a.json']);
}

/** The files of an invented extraction, by their names. */
async function filesOf(extraction, omit = []) {
  const folder = await writeExtraction(extraction, omit);
  try {
    return Object.fromEntries(
      readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .map((path) => [relative(folder, path), readFileSync(path, 'utf8')]),
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** A larger extraction: planned bills, savings, pots, names with bars, and what paid each spend. */
function aRichExtraction() {
  const extraction = anExtraction();
  const at = (row) => ({
    file: 'ZZ-2026/ZZ-march.xlsx',
    sheet: 'ZZ-sheet',
    range: `B${row}:D${row}`,
  });
  extraction.records.push(
    aRecord({
      id: 'aaaaaaaaaaaaaab1',
      direction: 'planned',
      date: null,
      label: 'ZZ-rent',
      source: at(40),
    }),
    aRecord({
      id: 'aaaaaaaaaaaaaab2',
      category: 'savings:ZZ-bank',
      tags: ['savings'],
      source: at(41),
    }),
    aRecord({
      id: 'aaaaaaaaaaaaaab3',
      category: 'pot:ZZ-cafe',
      tags: ['pot', 'ZZ|bar'],
      source: at(42),
    }),
    aRecord({
      id: 'aaaaaaaaaaaaaab4',
      category: 'daily',
      tags: ['daily'],
      label: 'ЗЗ|хлеб\nдва',
      source: at(43),
    }),
    aRecord({
      id: 'aaaaaaaaaaaaaab5',
      category: 'mandatory',
      tags: ['not_counted', 'ZZ-DAILY'],
      source: at(44),
    }),
    aRecord({ id: 'aaaaaaaaaaaaaab6', direction: 'carry_over', amount: '0.5', source: at(45) }),
    aRecord({
      id: 'aaaaaaaaaaaaaab7',
      direction: 'transfer',
      currency: 'EUR',
      amount: '-12.30',
      source: at(46),
    }),
  );
  extraction.unknowns.push({
    source: at(43),
    seen: 'a many-item row whose items do not add up to its amount',
    unclear: 'ZZ',
    record_id: 'aaaaaaaaaaaaaab4',
  });
  extraction.reconciliation[0].totals.push(aTotal({ cell: 'C31' }));
  extraction.paidFrom = aPaidFrom(extraction.records, {
    aaaaaaaaaaaaaaa1: ['zz-card-980', 'bank'],
    aaaaaaaaaaaaaab4: [null, null],
  });
  extraction.paidFrom.accounts = extraction.paidFrom.accounts.map((account, index) => ({
    ...account,
    balance: { currency: 'UAH', amountMinor: 77_700 + index, asOf: '2026-03-20' },
  }));
  return extraction;
}

export async function sheets(session) {
  const { run, sql, folder } = session;
  const load = (args = [], options = {}) =>
    run('sheets:import', ['zz-alice', '{}/a', ...args], options);
  const check = (options = {}) => run('sheets:check', ['zz-alice', '{}/a'], options);
  const change = async (id, set) =>
    sql(
      `UPDATE records SET ${set} WHERE source_cell_id = (SELECT id FROM source_cells WHERE extract_id = $1)`,
      [id],
    );
  await migrated(session);
  for (const name of ['sheets:import', 'sheets:check']) {
    for (const args of [
      [],
      ['zz-alice'],
      ['zz-alice', '{}', '--force'],
      ['zz-alice', '{}', 'x'],
      ['--dry-run', 'zz-alice'],
    ]) {
      await run(name, args, { exit: 1 });
    }
    await run(name, ['zz-alice', '{}/none'], { about: 'no folder', exit: 1 });
  }

  folder('a', await filesOf(anExtraction()));
  await run('sheets:check', ['zz-alice', '{}/a'], { about: 'before the import', exit: 1 });
  await run('sheets:import', ['zz-nobody', '{}/a'], { exit: 1 });
  await run('sheets:check', ['zz-nobody', '{}/a'], { exit: 1 });
  await run('sheets:import', ['zz-alice', '{}/a/records.jsonl'], { about: 'a file', exit: 1 });
  await load(['--dry-run'], { exit: 0 });
  await load([], { exit: 0 });
  await check({ exit: 0 });
  await run('sheets:import', ['zz-bob', '{}/a'], { about: 'of another user', exit: 1 });

  const rich = aRichExtraction();
  folder('a', await filesOf(rich));
  await sql(
    `INSERT INTO storages (user_id, name, kind) SELECT id, 'zz-CARD', 'bank_account' FROM users`,
  );
  await load(['--dry-run'], { about: 'rich' });
  await load([], { about: 'rich', exit: 0 });
  await check({ about: 'rich', exit: 0 });
  await change(
    'aaaaaaaaaaaaaaa1',
    `user_classified_at = now(), counted = FALSE, version = version + 1`,
  );
  await change('aaaaaaaaaaaaaab1', `direction = 'spend', paid_on = '2026-03-22'`);
  await change('aaaaaaaaaaaaaaa2', `storage_id = NULL, storage_basis = 'cleared'`);
  await check({ about: 'after the marks', exit: 0 });
  await load([], { about: 'keeps the marks', exit: 0 });
  await sql(
    `UPDATE records SET amount_minor = amount_minor + 1, label = 'ZZ-wrong' WHERE label = 'ZZ-rent'`,
  );
  await sql(`UPDATE balances SET kind = 'debt'`);
  await sql('DELETE FROM record_flags WHERE id = (SELECT min(id) FROM record_flags)');
  await check({ about: 'wrong rows', exit: 1 });

  await sql(`INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, unsettled_cell_id)
             SELECT user_id, '2026-03-20', '2026-03-16', '2026-04-15', 700, 'UAH', 'spend', id
               FROM unsettled_cells WHERE cell_range = 'H9'`);
  const next = aRichExtraction();
  next.records.shift();
  next.unknowns.splice(2, 1);
  next.records.push(
    aRecord({
      id: 'ccccccccccccccc1',
      amount: '7',
      source: { file: 'ZZ-2026/ZZ-april.xlsx', sheet: 'ZZ-sheet', range: 'G9:I9' },
    }),
  );
  next.records.find(({ id }) => id === 'aaaaaaaaaaaaaab1').direction = 'spend';
  next.paidFrom = aPaidFrom(next.records);
  folder('a', await filesOf(next));
  for (const args of [[], ['--dry-run'], ['--accept-lost'], ['--keep-both']]) {
    await load(args, { about: 'lost and doubled', exit: 1 });
  }
  await load(['--accept-lost', '--keep-both', '--dry-run'], { exit: 0 });
  await load(['--accept-lost', '--keep-both'], { exit: 0 });
  await check({ about: 'at the end' });
  delete next.paidFrom;
  folder('a', await filesOf(next));
  await load([], { about: 'with no paid-from.json', exit: 0 });
  await withoutDatabase(session, 'sheets:import', ['zz-alice', '{}/a']);
  await withoutDatabase(session, 'sheets:check', ['zz-alice', '{}/a']);
}

/** Extractions that a server must refuse, each on a user who has a good import already. */
export async function broken(session) {
  const { run, folder } = session;
  const load = (args, options) => run('sheets:import', ['zz-alice', '{}/a', ...args], options);
  const check = (options) => run('sheets:check', ['zz-alice', '{}/a'], options);
  await migrated(session);
  folder('a', await filesOf(anExtraction()));
  await load([], { exit: 0 });
  await check({ exit: 0 });

  const wrong = {
    'three decimals': (one) => (one.records[0].amount = '0.055'),
    'no number': (one) => (one.records[0].amount = 'ZZ'),
    'a huge amount': (one) => (one.records[0].amount = '99999999999999999999'),
    'an unknown currency': (one) => (one.records[0].currency = 'ZZZ'),
    'an unknown direction': (one) => (one.records[0].direction = 'ZZ'),
    'a day that is none': (one) => (one.records[0].date = '2026-02-30'),
    'the same id': (one) => (one.records[1].id = one.records[0].id),
    'a blank category': (one) => (one.records[0].category = ' '),
    'a saving with another name': (one) =>
      Object.assign(one.records[0], { category: 'saving-ZZ', tags: ['savings'] }),
    'an unknown record of a cell': (one) => (one.unknowns[0].record_id = 'ffffffffffffffff'),
    'an unknown file': (one) => (one.records[0].source.file = 'ZZ-none.xlsx'),
    'an amount with too many decimals': (one) => (one.balances[0].amount = '1.234'),
    'paid from another list': (one) => (one.paidFrom = aPaidFrom(one.records.slice(1))),
    'an account that is not there': (one) =>
      (one.paidFrom = aPaidFrom(one.records, { aaaaaaaaaaaaaaa1: ['zz-none', 'bank'] })),
  };
  for (const [about, spoil] of Object.entries(wrong)) {
    const extraction = anExtraction();
    spoil(extraction);
    folder('a', await filesOf(extraction));
    await load(['--dry-run', '--accept-lost', '--keep-both'], { about });
    await check({ about });
  }
  const files = await filesOf(aRichExtraction());
  for (const name of Object.keys(files)) {
    const { [name]: text, ...others } = files;
    for (const [about, content] of [
      [`no ${name}`, others],
      [`${name} is no JSON`, { ...files, [name]: `${text}{ZZ\n` }],
      [`${name} is empty`, { ...files, [name]: '' }],
      [`${name} holds a list`, { ...files, [name]: '[]' }],
      [`${name} is a folder`, { ...others, [`${name}/x`]: 'ZZ' }],
    ]) {
      folder('a', content);
      await load(['--dry-run', '--accept-lost', '--keep-both'], { about });
    }
  }
  folder('a', { ...files, 'import-report.md/x': 'ZZ', 'migration-check.md/x': 'ZZ' });
  await load(['--accept-lost', '--keep-both'], { about: 'no place for the report', exit: 1 });
  await check({ about: 'no place for the report', exit: 1 });
}

export async function fingerprint(session) {
  const { run, sql, folder, write, sides } = session;
  const name = 'data:fingerprint';
  await run(name, [], { about: 'before the first migration' });
  await migrated(session);
  await run(name, [], { about: 'no records', exit: 0 });
  folder('a', await filesOf(aRichExtraction()));
  await run('sheets:import', ['zz-alice', '{}/a'], { exit: 0 });
  await sql(`INSERT INTO storages (user_id, name, kind) SELECT id, 'ZZ-own', 'wallet' FROM users`);
  await sql(`INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label, storage_id)
             SELECT u.id, '2026-03-20', '2026-03-16', '2026-04-15', 700, 'UAH', 'spend', 'ЗЗ "own"\\ 😀', s.id
               FROM users AS u JOIN storages AS s ON s.user_id = u.id AND s.name = 'ZZ-own'`);
  await sql(
    `INSERT INTO text_translations (user_id, original, uk) SELECT id, 'ЗЗ', 'ЗЗ-укр' FROM users`,
  );
  await sql(
    `UPDATE users SET password_hash = '${cheapHash('zz').replace(/[^$]+\$[^$]+$/, 'ZZ$ZZ')}'`,
  );
  for (const args of [['--save'], ['--compare'], ['--force'], ['--save', '{}/f', 'x'], ['']]) {
    await run(name, args, { exit: 1 });
  }
  await run(name, [], { exit: 0 });
  await run(name, ['--save', '{}/f.json'], { exit: 0 });
  await run(name, ['--save', '{}/f.json'], { about: 'again', exit: 1 });
  await run(name, ['--save', '{}/none/f.json'], { exit: 1 });
  await run(name, ['--save', '{}'], { about: 'a folder', exit: 1 });
  await run(name, ['--compare', '{}/f.json'], { exit: 0 });
  await run(name, ['--compare', '{}/none.json'], { exit: 1 });
  await run(name, ['--compare', '{}'], { about: 'a folder', exit: 1 });
  for (const content of ['ZZ', '', '[]', '{}', 'null', '{"records":1}', '{"zz":"zz"}']) {
    write('g.json', content);
    await run(name, ['--compare', '{}/g.json'], { about: content, exit: 1 });
  }

  const [node, dotnet] = sides.map((side) => readFileSync(join(side.folder, 'f.json'), 'utf8'));
  for (const [side, text] of [
    [sides[0], dotnet],
    [sides[1], node],
  ]) {
    side.other = text;
  }
  if (node !== dotnet) session.found.push({ label: 'the saved files', part: 'text', node, dotnet });
  await run(name, ['--compare', '{}/f.json'], {
    about: 'the file of the other server is the same',
    exit: 0,
  });
  for (const change of [
    `UPDATE records SET amount_minor = amount_minor + 1 WHERE label LIKE 'ЗЗ "own"%'`,
    `UPDATE records SET storage_id = NULL WHERE label LIKE 'ЗЗ "own"%'`,
    `UPDATE categories SET name_uk = 'ЗЗ-укр' WHERE name = 'ZZ-food'`,
    `UPDATE text_translations SET uk = 'ЗЗ-інше'`,
    `DELETE FROM record_flags`,
  ]) {
    await sql(change);
    await run(name, ['--compare', '{}/f.json'], { about: change.slice(0, 40), exit: 1 });
  }
  await withoutDatabase(session, name, []);
}
