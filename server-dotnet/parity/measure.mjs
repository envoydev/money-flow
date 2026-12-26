import { createClient } from './client.mjs';
import { PASSWORD, USERS, USERS_SQL } from './data.mjs';
import { IMAGES, docker } from './images.mjs';
import { SIDES } from './programs.mjs';
import { makeCertificate, startServer, testLogin } from './servers.mjs';
import { makeStaticFolder } from './static-folder.mjs';

const USER = USERS[0];
const RECORDS = 12_000;
const ROUNDS = 3;
const REQUESTS = 60;
const WARM_UP = 40;
const AT_ONCE = 8;
const BURSTS = 3;
const BURST_REQUESTS = 2400;
const LAST_DAY = '2026-06-10';

const PATHS = {
  'health check': '/api/health',
  'web page': '/',
  'list of records': '/api/records?limit=50',
  'search in records': '/api/records?limit=50&q=ZZ-7',
  'totals of a year': '/api/totals?year=2026',
  accounts: '/api/storages',
  budget: '/api/budget?month=2026-05',
  names: '/api/names',
};

/** One user with the records of ten years, about as many as the real app has. */
const SEED_SQL = [
  `INSERT INTO categories (user_id, name) SELECT u.id, 'zz-category-' || n FROM users u, generate_series(1, 20) n
    WHERE u.username = '${USER}'`,
  `INSERT INTO storages (user_id, name, kind)
   SELECT u.id, 'ZZ-account-' || n, 'bank_account' FROM users u, generate_series(1, 5) n
    WHERE u.username = '${USER}'`,
  `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction,
                        category_id, storage_id, label)
   SELECT u.id, day, date_trunc('month', day)::date, (date_trunc('month', day) + interval '1 month')::date - 1,
          1000 + n, 'UAH', CASE WHEN n % 10 = 0 THEN 'income' ELSE 'spend' END,
          (SELECT min(id) FROM categories c WHERE c.user_id = u.id) + n % 20,
          (SELECT min(id) FROM storages s WHERE s.user_id = u.id) + n % 5, 'ZZ-' || n
     FROM users u, generate_series(1, ${RECORDS}) n, LATERAL (SELECT date '${LAST_DAY}' - n % 3650 AS day) d
    WHERE u.username = '${USER}'`,
  'ANALYZE',
];

const now = () => performance.now();

function percentile(values, part) {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))];
}

async function timed(client, path, headers) {
  const start = now();
  const { status } = await client.send({ method: 'GET', path, headers });
  if (status !== 200) throw new Error(`${path} answered ${status}`);
  return now() - start;
}

/** The memory that Docker counts for the container, in MiB. */
function memoryOf(side) {
  const text = docker(
    'stats',
    '--no-stream',
    '--format',
    '{{.MemUsage}}',
    `money-flow-parity-${side}-a`,
  );
  const [, number, unit] = /^([\d.]+)(KiB|MiB|GiB)/.exec(text);
  return Number(number) * { KiB: 1 / 1024, MiB: 1, GiB: 1024 }[unit];
}

async function signIn(client) {
  const answer = await client.send({
    method: 'POST',
    path: '/api/auth/login',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: USER, password: PASSWORD }),
  });
  if (answer.status !== 200) throw new Error(`the login answered ${answer.status}`);
  const cookies = answer.headers.filter(([name]) => name === 'set-cookie');
  const cookie = cookies.map(([, value]) => value.split(';')[0]).join('; ');
  return { cookie, accept: 'text/html,application/json' };
}

/** Uses one server alone, so the two never share the processor. */
async function measure(side, options) {
  const begun = now();
  const server = await startServer(side, options);
  const result = { side, 'start, with migrations': [now() - begun] };
  const client = createClient(server.port);
  try {
    await server.pool.query(...USERS_SQL);
    for (const statement of SEED_SQL) await server.pool.query(statement);
    const memory = [memoryOf(side)];
    const headers = await signIn(client);
    for (const path of Object.values(PATHS)) {
      for (let i = 0; i < WARM_UP; i += 1) await timed(client, path, headers);
    }
    for (let round = 0; round < ROUNDS; round += 1) {
      for (const [name, path] of Object.entries(PATHS)) {
        const times = (result[name] ??= []);
        for (let i = 0; i < REQUESTS; i += 1) times.push(await timed(client, path, headers));
      }
    }
    result.perSecond = [];
    for (let burst = 0; burst < BURSTS; burst += 1) {
      result.perSecond.push(await manyAtOnce(client, headers));
    }
    memory.push(memoryOf(side));
    result.memory = memory;
  } finally {
    client.close();
    await server.stop();
  }
  return result;
}

/** How many requests a second the server answers when several come at once. */
async function manyAtOnce(client, headers) {
  const paths = Object.values(PATHS);
  const start = now();
  let next = 0;
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      while (next < BURST_REQUESTS) await timed(client, paths[next++ % paths.length], headers);
    }),
  );
  return BURST_REQUESTS / ((now() - start) / 1000);
}

function table(results) {
  const rows = [['', ...results.map(({ side }) => side)]];
  const cell = (values) =>
    `${percentile(values, 0.5).toFixed(1)} / ${percentile(values, 0.95).toFixed(1)}`;
  rows.push(['memory after the start, MiB', ...results.map(({ memory }) => memory[0].toFixed(0))]);
  rows.push(['memory after the load, MiB', ...results.map(({ memory }) => memory[1].toFixed(0))]);
  const start = 'start, with migrations';
  rows.push([`${start}, ms`, ...results.map((one) => one[start][0].toFixed(0))]);
  for (const name of Object.keys(PATHS)) {
    rows.push([`${name}, ms (median / 95%)`, ...results.map((one) => cell(one[name]))]);
  }
  rows.push([
    `requests in a second, ${AT_ONCE} at once`,
    ...results.map((one) => percentile(one.perSecond, 0.5).toFixed(0)),
  ]);
  for (const row of rows) console.log(`| ${row.join(' | ')} |`);
}

async function main() {
  if (!IMAGES) throw new Error('measure the images: node parity/measure.mjs --images');
  const options = { login: testLogin(), certificate: makeCertificate() };
  const folder = makeStaticFolder();
  const results = [];
  try {
    for (const side of SIDES) {
      results.push(await measure(side, { ...options, staticDir: folder.path }));
    }
  } finally {
    options.certificate.remove();
    folder.remove();
  }
  table(results);
}

await main();
