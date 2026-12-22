import type pg from 'pg';
import { MAX_PASSWORD, MIN_PASSWORD, USERNAME, normalizeUsername } from '../auth/credentials.ts';
import { hashPassword } from '../auth/password.ts';
import { errorLabel } from '../http/logged-error.ts';

export interface UserAddDeps {
  readonly pool: pg.Pool;
  readonly prompt: (question: string) => Promise<string>;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

const UNIQUE_VIOLATION = '23505';

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === UNIQUE_VIOLATION
  );
}

export async function runUserAdd(argv: readonly string[], deps: UserAddDeps): Promise<number> {
  const username = normalizeUsername(argv[0] ?? '');
  if (argv.length !== 1 || !USERNAME.test(username)) {
    deps.err('usage: npm run user:add -- <username> (3-32 of a-z, 0-9, ., _, -)');
    return 1;
  }
  const password = await deps.prompt('Password: ');
  const again = await deps.prompt('Password again: ');
  if (password.length < MIN_PASSWORD) {
    deps.err(`password must be at least ${MIN_PASSWORD} characters`);
    return 1;
  }
  if (password.length > MAX_PASSWORD) {
    deps.err(`password must be at most ${MAX_PASSWORD} characters`);
    return 1;
  }
  if (password !== again) {
    deps.err('passwords do not match');
    return 1;
  }
  const passwordHash = await hashPassword(password);
  try {
    await deps.pool.query('INSERT INTO users (name, username, password_hash) VALUES ($1, $1, $2)', [
      username,
      passwordHash,
    ]);
  } catch (error) {
    if (isUniqueViolation(error)) {
      deps.err('username taken');
      return 1;
    }
    throw error;
  }
  const { rows } = await deps.pool.query<{ count: number }>('SELECT count(*) AS count FROM users');
  deps.out(`user ${username} created (${rows[0]?.count ?? 0} users)`);
  return 0;
}

function promptHidden(question: string): Promise<string> {
  const input = process.stdin;
  process.stdout.write(question);
  input.setRawMode(true);
  input.resume();
  input.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (error?: Error): void => {
      input.off('data', onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: string): void => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') return finish();
        if (char === '\u0003') return finish(new Error('cancelled'));
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else value += char;
      }
    };
    input.on('data', onData);
  });
}

async function main(): Promise<void> {
  if (!process.stdin.isTTY) {
    process.stderr.write('user:add needs a terminal for the password prompt\n');
    process.exitCode = 1;
    return;
  }
  const { parsePgConfig } = await import('../config.ts');
  const { createPool } = await import('../db/pool.ts');
  const pool = createPool(parsePgConfig(process.env), {
    error: ({ err }, msg) => process.stderr.write(`${msg}: ${errorLabel(err)}\n`),
  });
  try {
    process.exitCode = await runUserAdd(process.argv.slice(2), {
      pool,
      prompt: promptHidden,
      out: (line) => process.stdout.write(`${line}\n`),
      err: (line) => process.stderr.write(`${line}\n`),
    });
  } finally {
    await pool.end();
  }
}

if (import.meta.main) {
  await main();
}
