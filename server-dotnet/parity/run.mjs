import { parseArgs } from 'node:util';
import { CASES, MAIL_CASES } from './cases/index.mjs';
import { createClient } from './client.mjs';
import { USERS_SQL } from './data.mjs';
import { selfCheck } from './selfcheck.mjs';
import { makeCertificate, startServer, testLogin } from './servers.mjs';
import { createSession } from './session.mjs';

const SHOWN = 25;
const SHOWN_LENGTH = 600;

/** `--only records,moves` runs some groups; without it every group runs. */
function chosenCases() {
  const { values } = parseArgs({ options: { only: { type: 'string' } } });
  const all = { ...CASES, ...MAIL_CASES };
  const names = values.only?.split(',') ?? Object.keys(all);
  const unknown = names.filter((name) => !(name in all));
  if (unknown.length > 0) throw new Error(`no such cases: ${unknown.join(', ')}`);
  return names;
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
async function runRound(cases, names, options) {
  const servers = [];
  let clients = [];
  try {
    const started = await Promise.allSettled(
      ['node', 'dotnet'].map((side) => startServer(side, options)),
    );
    servers.push(...started.flatMap((one) => (one.status === 'fulfilled' ? [one.value] : [])));
    const failed = started.find((one) => one.status === 'rejected');
    if (failed !== undefined) throw failed.reason;
    clients = servers.map(({ port }) => createClient(port));
    const session = createSession(servers, clients);
    await session.sql(...USERS_SQL);
    for (const { log } of servers) log.entries.length = 0;
    for (const name of names) {
      await cases[name](session);
      await session.compareLogs(name);
    }
    report(session);
    return session.found.length;
  } finally {
    for (const client of clients) client.close();
    await Promise.all(servers.map((server) => server.stop()));
  }
}

async function main() {
  selfCheck();
  const chosen = chosenCases();
  const options = { login: testLogin(), certificate: makeCertificate() };
  let differences = 0;
  try {
    for (const [cases, withMail] of [
      [CASES, false],
      [MAIL_CASES, true],
    ]) {
      const names = chosen.filter((name) => name in cases);
      if (names.length > 0) differences += await runRound(cases, names, { ...options, withMail });
    }
  } finally {
    options.certificate.remove();
  }
  console.log(`\nall rounds: ${differences} differences`);
  process.exitCode = differences === 0 ? 0 : 1;
}

await main();
