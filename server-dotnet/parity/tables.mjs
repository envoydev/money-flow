import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { withCommandContainers } from './images.mjs';
import { SIDES, environment, run, sameProgram, wordsOf } from './programs.mjs';
import { connect, dropDatabase, recreateDatabase, testLogin } from './servers.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const USERNAME = 'zz-double';
const TIME = 'timestamp with time zone';

const COLUMNS_SQL = `
  SELECT table_name AS "table", column_name AS name, data_type AS type
    FROM information_schema.columns
   WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`;
const LINKS_SQL = `
  SELECT c.conrelid::regclass::text AS "table", a.attname AS name, c.confrelid::regclass::text AS target
    FROM pg_constraint AS c
   CROSS JOIN LATERAL unnest(c.conkey, c.confkey) AS pair (own, other)
    JOIN pg_attribute AS a ON a.attrelid = c.conrelid AND a.attnum = pair.own
    JOIN pg_attribute AS t ON t.attrelid = c.confrelid AND t.attnum = pair.other
   WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace AND t.attname = 'id'`;

/** Reads every table: its columns, the tables that its ids point to, and its rows. */
async function readTables(pool) {
  const tables = {};
  for (const { table, name, type } of (await pool.query(COLUMNS_SQL)).rows) {
    tables[table] ??= { columns: {}, rows: [] };
    tables[table].columns[name] = { type, target: null };
  }
  for (const { table, name, target } of (await pool.query(LINKS_SQL)).rows) {
    tables[table].columns[name].target = target;
  }
  for (const [name, table] of Object.entries(tables)) {
    const { rows } = await pool.query(`SELECT to_jsonb(t) AS row FROM "${name}" AS t`);
    table.rows = rows.map(({ row }) => row);
  }
  return tables;
}

/** One text per row: an id gives way to the row it names, a time to whether it is set. */
function digest(tables) {
  const done = {};
  const texts = (name) => {
    done[name] ??= tables[name].rows.map((row) => {
      const values = Object.entries(tables[name].columns)
        .filter(([column]) => column !== 'id')
        .map(([column, kind]) => [column, valueOf(row[column], column, kind)]);
      return { id: row.id, text: hash(JSON.stringify(values)) };
    });
    return done[name];
  };
  const byId = {};
  const valueOf = (value, column, { type, target }) => {
    if (value === null) return null;
    if (target !== null) {
      byId[target] ??= new Map(texts(target).map(({ id, text }) => [id, text]));
      return byId[target].get(value) ?? 'names no row';
    }
    if (type === TIME) return 'a time';
    return column === 'password_hash' ? value.split('$').slice(0, 4).join('$') : value;
  };
  return Object.fromEntries(
    Object.keys(tables).map((name) => [name, texts(name).map(({ text }) => text)]),
  );
}

function hash(text) {
  return createHash('sha256').update(text).digest('hex');
}

/** Counts per table the rows that only one side has; a changed value is one row on each side. */
function compare(one, other) {
  const [left, right] = [digest(one), digest(other)];
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].sort().map((table) => {
    const counts = new Map();
    for (const text of left[table] ?? []) counts.set(text, (counts.get(text) ?? 0) + 1);
    for (const text of right[table] ?? []) counts.set(text, (counts.get(text) ?? 0) - 1);
    const surplus = [...counts.values()];
    const sum = (list) => list.reduce((total, count) => total + Math.abs(count), 0);
    const differences = Math.max(
      sum(surplus.filter((count) => count > 0)),
      sum(surplus.filter((count) => count < 0)),
    );
    return { table, rows: left[table]?.length ?? 0, differences };
  });
}

export async function compareDatabases(one, other) {
  return compare(await readTables(one), await readTables(other));
}

/** Proves on invented tables that a changed, a missing and an extra row are each counted once. */
export function selfCheck() {
  const plain = { type: 'text', target: null };
  const make = (change = () => undefined) => {
    const tables = {
      parents: {
        columns: { id: plain, name: plain, made: { type: TIME, target: null } },
        rows: [
          { id: 1, name: 'ZZ-a', made: '2026-01-01' },
          { id: 2, name: 'ZZ-b', made: null },
        ],
      },
      children: {
        columns: { id: plain, parent: { type: 'bigint', target: 'parents' }, note: plain },
        rows: [
          { id: 7, parent: 1, note: 'ZZ-x' },
          { id: 8, parent: 2, note: 'ZZ-x' },
          { id: 9, parent: 2, note: null },
        ],
      },
    };
    change(tables);
    return tables;
  };
  const count = (change) => compare(make(), make(change)).map((table) => table.differences);

  assert.deepEqual(count(), [0, 0]);
  assert.deepEqual(
    count(({ parents, children }) => {
      for (const row of parents.rows) row.id += 10;
      for (const row of children.rows)
        Object.assign(row, { id: row.id + 5, parent: row.parent + 10 });
      parents.rows[0].made = '2026-02-02';
      children.rows.reverse();
    }),
    [0, 0],
  );
  assert.deepEqual(
    count(({ children }) => (children.rows[0].note = 'ZZ-y')),
    [1, 0],
  );
  assert.deepEqual(
    count(({ children }) => (children.rows[0].parent = 2)),
    [1, 0],
  );
  assert.deepEqual(
    count(({ children }) => children.rows.pop()),
    [1, 0],
  );
  assert.deepEqual(
    count(({ children }) => children.rows.push(children.rows[0])),
    [1, 0],
  );
  assert.deepEqual(
    count(({ parents }) => (parents.rows[1].made = '2026-01-01')),
    [2, 1],
  );
}

/** One server with its own database and its own copy of the extraction, because it writes a report there. */
async function prepare(side, login, source) {
  const database = `money_flow_import_${side}_test`;
  const folder = join(privateFolder(), 'parity', side);
  await recreateDatabase(login, database);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  cpSync(source, folder, { recursive: true });
  const env = environment(login, database);
  const migrated = await run(wordsOf(side, 'migrate'), env);
  assert.equal(migrated.code, 0, `${side}: migrate failed`);
  const pool = connect(login, database);
  await pool.query(`INSERT INTO users (name, username, password_hash) VALUES ($1, $1, 'none')`, [
    USERNAME,
  ]);
  return { side, database, folder, env, pool };
}

function privateFolder() {
  return (process.env.MONEY_FLOW_PRIVATE ?? join(ROOT, 'private')).replace(/^~/, homedir());
}

/** Runs one command on both sides; only the exit codes and the count of unlike lines are told. */
async function onBoth(servers, name, argsOf) {
  const results = await Promise.all(
    servers.map(({ side, env, ...server }) =>
      run([...wordsOf(side, name), ...argsOf(server)], env),
    ),
  );
  const [node, dotnet] = results.map(({ out, err }, index) =>
    sameProgram(`${out}\n--\n${err}`).replaceAll(servers[index].folder, '<folder>'),
  );
  const codes = results.map(({ code }) => code);
  const unlike = unlikeLines(node, dotnet) + (codes[0] === codes[1] ? 0 : 1);
  console.log(`${name}: exit ${codes.join(' and ')}, ${unlike} differences`);
  return { codes, unlike, texts: results.map(({ out }) => out) };
}

function unlikeLines(one, other) {
  const [left, right] = [one.split('\n'), other.split('\n')];
  const length = Math.max(left.length, right.length);
  return Array.from({ length }, (_, at) => left[at] !== right[at]).filter(Boolean).length;
}

/** Both servers import the same private files; no row, key or value of them is ever printed. */
async function doubleImport(source) {
  const login = testLogin();
  const servers = [];
  let failures = 0;
  const check = (passed) => (failures += passed ? 0 : 1);
  try {
    for (const side of SIDES) servers.push(await prepare(side, login, source));
    for (const round of ['first', 'second']) {
      console.log(`\n${round} import`);
      const loaded = await onBoth(servers, 'sheets:import', ({ folder }) => [USERNAME, folder]);
      check(loaded.unlike === 0 && loaded.codes.every((code) => code === 0));
      const checked = await onBoth(servers, 'sheets:check', ({ folder }) => [USERNAME, folder]);
      check(checked.unlike === 0 && checked.codes.every((code) => code === 0));
      const tables = await compareDatabases(servers[0].pool, servers[1].pool);
      for (const { table, rows, differences } of tables) {
        if (rows > 0 || differences > 0) {
          console.log(`  ${table}: ${rows} rows, ${differences} differences`);
        }
        check(differences === 0);
      }
    }
    for (const file of ['import-report.md', 'migration-check.md']) {
      const [node, dotnet] = servers.map(({ folder }) =>
        sameProgram(readFileSync(join(folder, file), 'utf8')),
      );
      console.log(`${file}: ${unlikeLines(node, dotnet)} differences`);
      check(node === dotnet);
    }
    check(await sameFingerprints(servers));
  } finally {
    for (const { pool, database, folder } of servers) {
      await pool.end();
      await dropDatabase(login, database);
      rmSync(folder, { recursive: true, force: true });
    }
    rmSync(join(privateFolder(), 'parity'), { recursive: true, force: true });
  }
  return failures;
}

/** Each server takes the checksums of both databases. */
async function sameFingerprints(servers) {
  const texts = [];
  for (const { env } of servers) {
    for (const side of SIDES) texts.push((await run(wordsOf(side, 'data:fingerprint'), env)).out);
  }
  const same = texts[0].length > 0 && texts.every((text) => text === texts[0]);
  const lines = texts[0].trim().split('\n').length;
  console.log(`data:fingerprint: ${lines} checksums, ${same ? 'all equal' : 'NOT EQUAL'}`);
  return same;
}

async function main() {
  const { values } = parseArgs({
    options: {
      'self-check': { type: 'boolean' },
      import: { type: 'string' },
      images: { type: 'boolean' },
    },
  });
  selfCheck();
  console.log('self-check: a changed, a missing and an extra row are each counted once');
  if (values.import === undefined) return;
  const folder = join(privateFolder(), 'parity');
  mkdirSync(folder, { recursive: true });
  const failures = await withCommandContainers(folder, () => doubleImport(resolve(values.import)));
  console.log(`\n${failures} checks failed`);
  process.exitCode = failures === 0 ? 0 : 1;
}

if (import.meta.main) await main();
