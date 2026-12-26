import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bank, broken, fingerprint, sheets, texts, user } from './cases/commands.mjs';
import { IMAGES, withCommandContainers } from './images.mjs';
import { SIDES, environment, run, runOnTerminal, sameProgram, wordsOf } from './programs.mjs';
import { connect, dropDatabase, recreateDatabase, testLogin } from './servers.mjs';
import { compareDatabases } from './tables.mjs';

const GROUPS = { user, fingerprint, texts, bank, sheets, broken };
const SHOWN_LENGTH = 700;
/** .NET tells a terminal how it wants the keys; nothing of it is seen. */
const TERMINAL_MODES = /\u001b(\[\?\d+[hl]|[=>])/g;

const FOLDER_OF_A_SIDE = /[^\s"'`]*\/mf-commands-\w{6}\/(node|dotnet)(-\d+)?(?![\w-])/g;

/** Runs the same commands with the same invented data on both servers and keeps what differs. */
async function createSession(login, group) {
  const root = mkdtempSync(join(tmpdir(), 'mf-commands-'));
  const sides = [];
  for (const side of SIDES) {
    const database = `money_flow_parity_${group}_${side}_test`;
    const folder = join(root, side);
    mkdirSync(folder);
    await recreateDatabase(login, database);
    const env = environment(login, database);
    sides.push({ side, database, folder, env, pool: connect(login, database) });
  }
  const session = { sides, runs: 0, found: [], modes: 0 };

  session.sql = async (text, values) => {
    const answers = [];
    for (const { pool } of sides) answers.push((await pool.query(text, values)).rows);
    return answers;
  };

  /** Writes the same file for both; an object becomes JSON. */
  session.write = (name, content) => {
    for (const { folder } of sides) {
      const text = typeof content === 'string' ? content : JSON.stringify(content);
      writeFileSync(join(folder, name), text);
    }
  };

  session.folder = (name, files) => {
    for (const { folder } of sides) {
      rmSync(join(folder, name), { recursive: true, force: true });
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(join(folder, name, file, '..'), { recursive: true });
        writeFileSync(join(folder, name, file), text);
      }
    }
  };

  /**
   * Runs one command on both. In `args`, `{}` stands for the folder of the side. `keys` are the answers
   * that are typed on a terminal, `input` is what comes through a pipe.
   */
  session.run = async (name, args = [], options = {}) => {
    session.runs += 1;
    const results = await Promise.all(sides.map((one) => runOn(one, name, args, options)));
    const label = `${name} ${args.join(' ')}${options.about ? ` (${options.about})` : ''}`;
    const [node, dotnet] = results;
    for (const part of ['code', 'out', 'err', 'files']) {
      if (node[part] !== dotnet[part] && !(options.onlyCode && part !== 'code')) {
        session.found.push({ label, part, node: node[part], dotnet: dotnet[part] });
      }
    }
    if (options.exit !== undefined && node.code !== options.exit) {
      session.found.push({
        label,
        part: 'expected exit code',
        node: node.code,
        dotnet: options.exit,
      });
    }
    if (options.tables !== false) {
      for (const { table, differences } of await compareDatabases(sides[0].pool, sides[1].pool)) {
        if (differences > 0)
          session.found.push({ label, part: `table ${table}`, node: differences, dotnet: '' });
      }
    }
    return node;
  };

  async function runOn(one, name, args, { keys, input, changes = {} }) {
    if (IMAGES) moveFolder(one, session.runs);
    const { side, folder, env } = one;
    const words = [...wordsOf(side, name), ...args.map((arg) => arg.replaceAll('{}', folder))];
    const settings = Object.fromEntries(
      Object.entries({ ...env, ...changes }).filter(([, value]) => value !== null),
    );
    const result =
      keys === undefined
        ? await run(words, settings, input)
        : await runOnTerminal(words, settings, keys);
    const plain = (text) =>
      sameProgram(
        text.replace(TERMINAL_MODES, () => ((session.modes += 1), '')).replaceAll('\r\n', '\n'),
      ).replaceAll(FOLDER_OF_A_SIDE, '<folder>');
    return {
      code: result.code,
      out: plain(result.out),
      err: plain(result.err),
      files: plain(filesIn(folder)),
    };
  }

  session.stop = async () => {
    for (const { pool, database } of sides) {
      await pool.end();
      await dropDatabase(login, database);
    }
    rmSync(root, { recursive: true, force: true });
  };
  return session;
}

/** A container can see an old state of a folder that the Mac made again, so each run gets a new path. */
function moveFolder(one, number) {
  const next = `${one.folder.replace(/-\d+$/, '')}-${number}`;
  cpSync(one.folder, next, { recursive: true });
  rmSync(one.folder, { recursive: true });
  one.folder = next;
}

/** Every file with its rights and its text, so a report or a saved file is compared too. */
function filesIn(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
    .map(
      (path) =>
        `${path} ${(statSync(path).mode & 0o777).toString(8)}\n${readFileSync(path, 'utf8')}`,
    )
    .join('\n');
}

/** Each group has databases of its own, so the groups run at once. */
async function runGroup(name, login) {
  const session = await createSession(login, name);
  try {
    await GROUPS[name](session);
  } catch (error) {
    session.found.push({ label: name, part: 'stopped', node: error.message, dotnet: '' });
  } finally {
    await session.stop();
  }
  for (const { label, part, node, dotnet } of session.found) {
    console.log(`\n${label} - ${part}\n  node:   ${short(node)}\n  dotnet: ${short(dotnet)}`);
  }
  const modes = session.modes > 0 ? `, ${session.modes} terminal modes left out` : '';
  console.log(`${name}: ${session.runs} runs, ${session.found.length} differences${modes}`);
  return session.found.length;
}

async function main() {
  const chosen = process.argv.slice(2).filter((word) => word !== '--images');
  const names = chosen.length > 0 ? chosen : Object.keys(GROUPS);
  const unknown = names.filter((name) => !(name in GROUPS));
  if (unknown.length > 0) throw new Error(`no such commands: ${unknown.join(', ')}`);
  const login = testLogin();
  const counts = await withCommandContainers(tmpdir(), () =>
    Promise.all(names.map((name) => runGroup(name, login))),
  );
  const failures = counts.reduce((total, count) => total + count, 0);
  console.log(`\nall commands: ${failures} differences`);
  process.exitCode = failures === 0 ? 0 : 1;
}

function short(value) {
  return JSON.stringify(value).slice(0, SHOWN_LENGTH);
}

await main();
