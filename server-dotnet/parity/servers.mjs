import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import pg from '../../server/node_modules/pg/lib/index.js';
import { HOME_LIMITS, IMAGES, IMAGE_OF, MAC_HOST } from './images.mjs';
import { SMTP_USER, startSmtp } from './smtp.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
export const DOTNET_PROGRAM = join(
  ROOT,
  'server-dotnet/src/MoneyFlow.Server/bin/Debug/net11.0/money-flow',
);
const START_LIMIT_MS = 20_000;
const TEST_PORT = '55432';
const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

/** The login of the test container; every database that this tool touches is one of its own. */
export function testLogin() {
  const folder = (process.env.MONEY_FLOW_PRIVATE ?? join(ROOT, 'private')).replace(/^~/, homedir());
  process.loadEnvFile(join(folder, '.env.test'));
  const { PGHOST, PGPORT, PGUSER, PGPASSWORD } = process.env;
  if (!LOCAL_HOSTS.includes(PGHOST) || PGPORT !== TEST_PORT) {
    throw new Error('refusing to touch a database that is not the local test container');
  }
  return { PGHOST, PGPORT, PGUSER, PGPASSWORD };
}

export function connect(login, database) {
  return new pg.Pool({
    host: login.PGHOST,
    port: Number(login.PGPORT),
    user: login.PGUSER,
    password: login.PGPASSWORD,
    database,
  });
}

export async function recreateDatabase(login, name) {
  if (!/^money_flow_(parity_[a-z_]+|import_(node|dotnet))_test$/.test(name))
    throw new Error(`not a parity database: ${name}`);
  const admin = connect(login, 'postgres');
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
}

export async function dropDatabase(login, name) {
  const admin = connect(login, 'postgres');
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  } finally {
    await admin.end();
  }
}

/** A self-signed certificate that lives as long as the run. */
export function makeCertificate() {
  const folder = mkdtempSync(join(tmpdir(), 'mf-parity-'));
  const cert = join(folder, 'cert.pem');
  const key = join(folder, 'key.pem');
  execFileSync(
    'openssl',
    [
      ...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes'],
      ...['-days', '1', '-subj', '/CN=localhost'],
      ...['-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1,DNS:host.docker.internal'],
      ...['-keyout', key, '-out', cert],
    ],
    { stdio: 'ignore' },
  );
  return { cert, key, remove: () => rmSync(folder, { recursive: true, force: true }) };
}

const ROUND_NAMES = ['a', 'b', 'c', 'd', 'e'];

/** Rounds run at once, so each one has its own ports and databases. */
const PROGRAMS = {
  node: { command: process.execPath, args: [join(ROOT, 'server/src/main.ts')], port: 18443 },
  dotnet: { command: DOTNET_PROGRAM, args: ['start'], port: 18444 },
};
const RUNTIME_IMAGE = 'mcr.microsoft.com/dotnet/aspnet:11.0';

/**
 * Runs a server in a container: one of the finished images, or the built .NET server in the runtime
 * image. On a Mac .NET trusts only the keychain, on Linux also the certificate that SSL_CERT_FILE
 * names, which the mail server of this tool has.
 */
function inContainer({ side, round, command, args, port }, env, staticDir) {
  const settings = {
    ...env,
    PGHOST: MAC_HOST,
    TLS_CERT_FILE: '/tls/cert.pem',
    TLS_KEY_FILE: '/tls/key.pem',
    SSL_CERT_FILE: '/tls/cert.pem',
    NODE_EXTRA_CA_CERTS: '/tls/cert.pem',
    ...(env.SMTP_HOST === undefined ? {} : { SMTP_HOST: MAC_HOST }),
    ...(staticDir === undefined ? {} : { STATIC_DIR: '/pages' }),
  };
  const folders = {
    '/tls': dirname(env.TLS_CERT_FILE),
    ...(staticDir === undefined ? {} : { '/pages': staticDir }),
    ...(IMAGES ? {} : { '/app': dirname(command) }),
  };
  const words = IMAGES
    ? [IMAGE_OF[side]]
    : [RUNTIME_IMAGE, 'dotnet', '/app/money-flow.dll', ...args];
  return {
    command: 'docker',
    args: [
      ...['run', '--rm', '--name', `money-flow-parity-${side}-${ROUND_NAMES[round]}`],
      ...[...HOME_LIMITS, '-p', `127.0.0.1:${port}:${port}`],
      ...Object.entries(folders).flatMap(([to, from]) => ['-v', `${from}:${to}:ro`]),
      ...Object.keys(settings).flatMap((name) => ['-e', name]),
      ...words,
    ],
    env: { ...settings, PATH: process.env.PATH, HOME: homedir() },
  };
}

function mailSettings(smtp) {
  return {
    SMTP_HOST: 'localhost',
    SMTP_PORT: String(smtp.port),
    SMTP_USER,
    SMTP_PASSWORD: 'invented mail password',
    MAIL_FROM: 'Money Flow <zz-from@example.test>',
    APP_URL: 'https://money.example.test:8443',
  };
}

/** Starts one server on its own new database and waits until it listens. */
export async function startServer(
  side,
  { login, certificate, staticDir, withMail = false, round = 0 },
) {
  const program = { ...PROGRAMS[side], side, round, port: PROGRAMS[side].port + round * 2 };
  if (!existsSync(program.command)) throw new Error(`build the server first: ${program.command}`);
  const database = `money_flow_parity_round_${ROUND_NAMES[round]}_${side}_test`;
  await recreateDatabase(login, database);
  const smtp = withMail ? await startSmtp(certificate) : null;
  const env = {
    ...login,
    PGDATABASE: database,
    PORT: String(program.port),
    TLS_CERT_FILE: certificate.cert,
    TLS_KEY_FILE: certificate.key,
    ...(staticDir === undefined ? {} : { STATIC_DIR: staticDir }),
    ...(smtp === null ? {} : mailSettings(smtp)),
  };
  const native = {
    ...program,
    env: {
      PATH: process.env.PATH,
      HOME: homedir(),
      DOTNET_ROOT: process.env.DOTNET_ROOT ?? join(homedir(), '.dotnet'),
      NODE_EXTRA_CA_CERTS: certificate.cert,
      ...env,
    },
  };
  const contained = IMAGES || (withMail && side === 'dotnet');
  const run = contained ? inContainer(program, env, staticDir) : native;
  const child = spawn(run.command, run.args, { env: run.env, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = readLog(child);
  const pool = connect(login, database);
  const server = {
    side,
    database,
    port: program.port,
    pool,
    log,
    smtp,
    async stop() {
      const ended = log.ended;
      child.kill('SIGTERM');
      await ended;
      await smtp?.stop();
      await pool.end();
      await dropDatabase(login, database);
    },
  };
  try {
    await log.waitFor('listening');
  } catch (error) {
    await server.stop();
    throw error;
  }
  return server;
}

function readLog(child) {
  const entries = [];
  let rest = '';
  let errors = '';
  let wake = () => undefined;
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    entries.push(...lines.map((line) => JSON.parse(line)));
    wake();
  });
  child.stderr.setEncoding('utf8').on('data', (chunk) => (errors += chunk));
  let ended = false;
  const end = new Promise((done) => {
    child.once('close', () => {
      ended = true;
      wake();
      done();
    });
  });
  return {
    entries,
    ended: end,
    async waitFor(msg, count = 1) {
      const until = Date.now() + START_LIMIT_MS;
      while (entries.filter((entry) => entry.msg === msg).length < count) {
        if (ended || Date.now() > until) throw new Error(`no '${msg}' in the log\n${errors}`);
        await new Promise((done) => {
          wake = done;
          setTimeout(done, 250);
        });
      }
    },
  };
}
