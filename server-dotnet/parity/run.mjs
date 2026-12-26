import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { ROUNDS } from './cases/index.mjs';
import { createClient } from './client.mjs';
import { USERS_SQL } from './data.mjs';
import { SIDES } from './programs.mjs';
import { selfCheck } from './selfcheck.mjs';
import { makeCertificate, startServer, testLogin } from './servers.mjs';
import { makeStaticFolder } from './static-folder.mjs';
import { createSession } from './session.mjs';

const SHOWN = 25;
const SHOWN_LENGTH = 600;

/** `--only records,moves` runs some groups; without it every group runs. */
function chosenCases() {
  const { values } = parseArgs({
    options: { only: { type: 'string' }, images: { type: 'boolean' } },
  });
  const all = ROUNDS.flatMap(({ cases }) => Object.keys(cases));
  const names = values.only?.split(',') ?? all;
  const unknown = names.filter((name) => !all.includes(name));
  if (unknown.length > 0) throw new Error(`no such cases: ${unknown.join(', ')}`);
  return { names, whole: values.only === undefined };
}

/** Every reason that the Node server can answer with, read from its own list. */
function allReasons() {
  const source = readFileSync(join(import.meta.dirname, '../../server/src/http/errors.ts'), 'utf8');
  const list = /export type Reason =([^;]+);/.exec(source)?.[1] ?? '';
  const reasons = [...list.matchAll(/'([a-z_]+)'/g)].map(([, reason]) => reason);
  if (reasons.length === 0) throw new Error('found no reasons in errors.ts');
  return reasons;
}

function report(session) {
  const { found, seen, masks } = session;
  for (const { name, what, node, dotnet } of found.slice(0, SHOWN)) {
    console.log(`\n${name} - ${what}\n  node:   ${short(node)}\n  dotnet: ${short(dotnet)}`);
  }
  const marks = [...masks.counts].map((pair) => pair.join(' ')).join(', ');
  console.log(`\nmarks in place of values: ${marks}`);
  console.log(
    `reasons compared: ${seen.reasons.size}; log lines: ${seen.logLines ?? 0}; mails: ${seen.mails ?? 0}`,
  );
  console.log(`${seen.requests} requests, ${found.length} differences`);
}

function short(value) {
  return (typeof value === 'string' ? value : (JSON.stringify(value) ?? 'nothing')).slice(
    0,
    SHOWN_LENGTH,
  );
}

/** Runs some groups on a new pair of servers, each with a new database. */
async function runRound(cases, options) {
  const servers = [];
  let clients = [];
  try {
    const started = await Promise.allSettled(SIDES.map((side) => startServer(side, options)));
    servers.push(...started.flatMap((one) => (one.status === 'fulfilled' ? [one.value] : [])));
    const failed = started.find((one) => one.status === 'rejected');
    if (failed !== undefined) throw failed.reason;
    clients = servers.map(({ port }) => createClient(port));
    const session = createSession(servers, clients);
    await session.sql(...USERS_SQL);
    for (const { log } of servers) log.entries.length = 0;
    for (const [name, run] of cases) {
      await run(session);
      await session.compareLogs(name);
    }
    return session;
  } finally {
    for (const client of clients) client.close();
    await Promise.all(servers.map((server) => server.stop()));
  }
}

/** Prints each round; a round that stopped counts as a difference and hides no other round. */
function reportAll(results) {
  let differences = 0;
  const reasons = new Set();
  for (const { status, value, reason } of results) {
    if (status === 'rejected') {
      console.log(`\na round stopped: ${reason?.stack ?? reason}`);
      differences += 1;
      continue;
    }
    report(value);
    differences += value.found.length;
    for (const name of value.seen.reasons.keys()) reasons.add(name);
  }
  return { differences, reasons };
}

async function main() {
  selfCheck();
  const { names, whole } = chosenCases();
  const options = { login: testLogin(), certificate: makeCertificate() };
  const folder = makeStaticFolder();
  let results;
  try {
    const runs = ROUNDS.flatMap(({ cases, withMail }, round) => {
      const chosen = Object.entries(cases).filter(([name]) => names.includes(name));
      if (chosen.length === 0) return [];
      const files = withMail ? {} : { staticDir: folder.path };
      return [runRound(chosen, { ...options, ...files, withMail, round })];
    });
    results = await Promise.allSettled(runs);
  } finally {
    options.certificate.remove();
    folder.remove();
  }
  const { differences, reasons } = reportAll(results);
  const missing = whole ? allReasons().filter((reason) => !reasons.has(reason)) : [];
  console.log(`\nall rounds: ${differences} differences, ${reasons.size} reasons compared`);
  if (missing.length > 0) console.log(`reasons never compared: ${missing.join(', ')}`);
  process.exitCode = differences === 0 && missing.length === 0 ? 0 : 1;
}

await main();
