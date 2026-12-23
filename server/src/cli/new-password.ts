import type pg from 'pg';
import { MAX_PASSWORD, MIN_PASSWORD } from '../auth/credentials.ts';
import { errorLabel } from '../http/logged-error.ts';

export interface PasswordDeps {
  readonly pool: pg.Pool;
  readonly prompt: (question: string) => Promise<string>;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

/** Asks twice; undefined after it has said why the password is refused. */
export async function askNewPassword(deps: PasswordDeps): Promise<string | undefined> {
  const password = await deps.prompt('Password: ');
  const again = await deps.prompt('Password again: ');
  if (password.length < MIN_PASSWORD) {
    deps.err(`password must be at least ${MIN_PASSWORD} characters`);
    return undefined;
  }
  if (password.length > MAX_PASSWORD) {
    deps.err(`password must be at most ${MAX_PASSWORD} characters`);
    return undefined;
  }
  if (password !== again) {
    deps.err('passwords do not match');
    return undefined;
  }
  return password;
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

export async function runPasswordCommand(
  name: string,
  run: (argv: readonly string[], deps: PasswordDeps) => Promise<number>,
): Promise<void> {
  if (!process.stdin.isTTY) {
    process.stderr.write(`${name} needs a terminal for the password prompt\n`);
    process.exitCode = 1;
    return;
  }
  const { parsePgConfig } = await import('../config.ts');
  const { createPool } = await import('../db/pool.ts');
  const pool = createPool(parsePgConfig(process.env), {
    error: ({ err }, msg) => process.stderr.write(`${msg}: ${errorLabel(err)}\n`),
  });
  try {
    process.exitCode = await run(process.argv.slice(2), {
      pool,
      prompt: promptHidden,
      out: (line) => process.stdout.write(`${line}\n`),
      err: (line) => process.stderr.write(`${line}\n`),
    });
  } finally {
    await pool.end();
  }
}
