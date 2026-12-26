import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { IMAGES, MAC_HOST, wordsInImage } from './images.mjs';
import { DOTNET_PROGRAM } from './servers.mjs';

export const SIDES = ['node', 'dotnet'];

const CLI = join(resolve(import.meta.dirname, '../..'), 'server/src/cli');
const TERMINAL = join(import.meta.dirname, 'terminal.exp');
const TIME_LIMIT_MS = 300_000;

/** The words that start a command of one server. */
export function wordsOf(side, name) {
  if (IMAGES) return wordsInImage(side, name);
  return side === 'node'
    ? [process.execPath, join(CLI, `${name.replace(':', '-')}.ts`)]
    : [DOTNET_PROGRAM, name];
}

export function environment(login, database) {
  return {
    PATH: process.env.PATH,
    HOME: homedir(),
    TERM: 'xterm-256color',
    DOCKER_CLI_HINTS: 'false',
    DOTNET_ROOT: process.env.DOTNET_ROOT ?? join(homedir(), '.dotnet'),
    ...login,
    ...(IMAGES ? { PGHOST: MAC_HOST } : {}),
    PGDATABASE: database,
  };
}

/** Runs a program to its end; `input` goes through a pipe. */
export function run([command, ...args], env, input = '') {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { env, timeout: TIME_LIMIT_MS });
    const text = { out: '', err: '' };
    child.stdout.setEncoding('utf8').on('data', (chunk) => (text.out += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk) => (text.err += chunk));
    child.once('error', fail);
    child.once('close', (code, signal) => done({ code: code ?? signal, ...text }));
    child.stdin.on('error', () => undefined).end(input);
  });
}

/** Runs a program on a terminal and types the keys, one text for each question. */
export async function runOnTerminal(words, env, keys) {
  const folder = mkdtempSync(join(tmpdir(), 'mf-terminal-'));
  const errors = join(folder, 'errors.txt');
  try {
    const onTerminal = words.map((word) => (IMAGES && word === '-i' ? '-it' : word));
    const typed = ['/usr/bin/expect', TERMINAL, errors, keys.join('\n'), ...onTerminal];
    const result = await run(typed, env);
    return { ...result, err: readFileSync(errors, 'utf8') };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The keys that answer both questions for a new password. */
export function twice(one, two = one) {
  return [`${one}\\r`, `${two}\\r`];
}

/** The name of the program is the one word that the change of the server changes. */
export function sameProgram(text) {
  return text.replace(/npm run ([a-z]+:[a-z]+)( --)?/g, 'money-flow $1');
}
