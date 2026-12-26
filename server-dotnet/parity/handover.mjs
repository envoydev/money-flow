import { createClient } from './client.mjs';
import { SIDES, environment, run, runOnTerminal, twice, wordsOf } from './programs.mjs';
import {
  connect,
  dropDatabase,
  makeCertificate,
  recreateDatabase,
  startServer,
  testLogin,
} from './servers.mjs';

const DATABASE = 'money_flow_parity_handover_test';
const FIRST = 'invented first words 1';
const SECOND = 'invented second words 2';

async function migrate(side, login) {
  const { code, out, err } = await run(wordsOf(side, 'migrate'), environment(login, DATABASE));
  if (code !== 0) throw new Error(`${side}: migrate failed\n${err}`);
  return out;
}

const STATE_SQL = [
  'SELECT to_jsonb(m) AS row FROM schema_migrations m ORDER BY m::text',
  `SELECT to_jsonb(c) - 'table_catalog' AS row FROM information_schema.columns c
    WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`,
  `SELECT indexdef AS row FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`,
  `SELECT conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) AS row
     FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`,
  `SELECT pg_get_functiondef(oid) AS row FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace ORDER BY 1`,
];

/** The applied versions with their times, then every column, index, constraint and function. */
async function stateOf(login) {
  const pool = connect(login, DATABASE);
  try {
    const parts = [];
    for (const query of STATE_SQL) {
      parts.push((await pool.query(query)).rows.map(({ row }) => row));
    }
    return parts;
  } finally {
    await pool.end();
  }
}

/** One server makes the schema, then the other one must accept it and change nothing. */
async function handOver(login, first, second) {
  await recreateDatabase(login, DATABASE);
  const newText = await migrate(first, login);
  const before = await stateOf(login);
  const againText = await migrate(second, login);
  const after = await stateOf(login);
  const versions = before[0].length;
  const same = versions > 0 && JSON.stringify(before) === JSON.stringify(after);
  console.log(`${first} then ${second}: ${versions} versions, ${same ? 'no change' : 'CHANGED'}`);
  return { newText, againText, schema: JSON.stringify(before.slice(1)), same };
}

async function setPassword(side, command, server, login, password) {
  const words = [...wordsOf(side, command), `zz-by-${side}`];
  const { code, err } = await runOnTerminal(
    words,
    environment(login, server.database),
    twice(password),
  );
  if (code !== 0) throw new Error(`${side}: ${command} failed\n${err}`);
}

function signIn(client, username, password) {
  return client.send({
    method: 'POST',
    path: '/api/auth/login',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
}

/** The commands of one server write into the database of the other, which must take the password. */
async function signInBothWays(login) {
  const certificate = makeCertificate();
  const servers = [];
  const clients = [];
  const checks = {};
  try {
    for (const side of SIDES) servers.push(await startServer(side, { login, certificate }));
    for (const [index, server] of servers.entries()) {
      const client = createClient(server.port);
      clients.push(client);
      const by = SIDES[1 - index];
      const name = `zz-by-${by}`;
      await setPassword(by, 'user:add', server, login, FIRST);
      const added = await signIn(client, name, FIRST);
      await setPassword(by, 'user:password', server, login, SECOND);
      const changed = await signIn(client, name, SECOND);
      const old = await signIn(client, name, FIRST);
      checks[`${server.side} takes a user that ${by} added`] = added.status === 200;
      checks[`${server.side} takes a password that ${by} changed, not the old one`] =
        changed.status === 200 && old.status === 401;
      checks[`${servers[1 - index].side} takes a session that ${server.side} made`] =
        await sessionGoesOver(server, servers[1 - index], name, changed);
    }
  } finally {
    for (const client of clients) client.close();
    await Promise.all(servers.map((server) => server.stop()));
    certificate.remove();
  }
  return checks;
}

/** Puts the stored session into the database of the other server and uses its cookie there. */
async function sessionGoesOver(from, to, username, { headers }) {
  const [user] = (
    await from.pool.query('SELECT name, password_hash FROM users WHERE username = $1', [username])
  ).rows;
  const { rows } = await from.pool.query(
    `SELECT s.token_hash, s.xsrf_hash, s.expires_at FROM sessions AS s
       JOIN users AS u ON u.id = s.user_id WHERE u.username = $1`,
    [username],
  );
  const id = await to.pool.query(
    'INSERT INTO users (name, username, password_hash) VALUES ($1, $1, $2) RETURNING id',
    [`${username}-over`, user.password_hash],
  );
  for (const row of rows) {
    await to.pool.query(
      'INSERT INTO sessions (user_id, token_hash, xsrf_hash, expires_at) VALUES ($1, $2, $3, $4)',
      [id.rows[0].id, row.token_hash, row.xsrf_hash, row.expires_at],
    );
  }
  const cookie = headers
    .filter(([name]) => name === 'set-cookie')
    .map(([, value]) => value.split(';')[0])
    .join('; ');
  const client = createClient(to.port);
  try {
    const { status, text } = await client.send({
      method: 'GET',
      path: '/api/auth/me',
      headers: { cookie },
    });
    return status === 200 && text.includes(`${username}-over`);
  } finally {
    client.close();
  }
}

async function main() {
  const login = testLogin();
  try {
    const node = await handOver(login, 'node', 'dotnet');
    const dotnet = await handOver(login, 'dotnet', 'node');
    const checks = {
      'the second server changes nothing': node.same && dotnet.same,
      'both servers make the same schema': node.schema === dotnet.schema,
      'both print the same text on a new database': node.newText === dotnet.newText,
      'both print the same text on a current database': node.againText === dotnet.againText,
      ...(await signInBothWays(login)),
    };
    for (const [name, passed] of Object.entries(checks)) {
      console.log(`${passed ? 'ok' : 'FAILED'} - ${name}`);
    }
    process.exitCode = Object.values(checks).every(Boolean) ? 0 : 1;
  } finally {
    await dropDatabase(login, DATABASE);
  }
}

await main();
