// Downloads the accounts and the payments of monobank into private/bank/monobank/. It only reads, one
// call in 61 seconds, and asks for a month again only when its file was saved before the month ended:
//   node --env-file=.alfred/.secrets tools/bank/fetch.mjs
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const API = 'https://api.monobank.ua';
const CALL_EVERY_MS = 61_000;
const CALL_TIMEOUT_MS = 50_000;
const MAX_TRIES = 8;
const FULL_PAGE = 500;
// tools/bank/download.py knows the same first month.
const FIRST_MONTH = '2017-10';
// An account ends where the bank refuses its months, not where it is empty: a card can lie unused for
// years.
const REFUSED_IN_A_ROW = 3;
const REFUSED_LINE = / refused \d+$/;

/**
 * Says if the bank has to be asked for a month.
 * @param {string} month - Such as 2026-12.
 * @param {number | undefined} savedAt - When its file was saved, in milliseconds; none with no file.
 */
export function mustAsk(month, savedAt) {
  return savedAt === undefined || savedAt < startOf(month, 1);
}

/**
 * Puts the bank's list of accounts and jars over the saved one, found by their ids. An entry keeps its
 * place and its file name for ever; one that the bank no longer lists stays, marked as gone.
 */
export function mergeAccounts(saved, fresh) {
  return {
    accounts: mergeList(
      saved.accounts.map((one) => ({ ...one, fileName: one.fileName ?? cardName(one) })),
      fresh.accounts,
      (taken, one) => firstFree(taken, (n) => cardName(one, n)),
    ),
    jars: mergeList(
      (saved.jars ?? []).map((one, i) => ({
        ...one,
        fileName: one.fileName ?? jarName(one, i + 1),
      })),
      fresh.jars ?? [],
      (taken, one) => jarName(one, taken.length + 1),
    ),
  };
}

/**
 * Brings the folder up to date with the bank.
 * @param {(path: string) => Promise<any>} ask - Gives the bank's answer, or `{ refused: <status> }`.
 */
export async function download(folder, ask, now = new Date()) {
  const fresh = await ask('/personal/client-info');
  if (fresh.refused) throw new Error('the bank refused the key');
  // Without this an empty answer would mark each account as gone.
  if (!fresh.accounts?.length) throw new Error('the bank listed no account');

  const infoFile = join(folder, 'client-info.json');
  const saved = existsSync(infoFile) ? readJson(infoFile) : { accounts: [], jars: [] };
  const merged = mergeAccounts(saved, fresh);
  const log = openLog(join(folder, 'fetch.log'));
  writeJson(infoFile, { ...fresh, ...merged });
  for (const account of [...merged.accounts, ...merged.jars]) {
    if (account.gone) await finishGoneAccount(folder, account, ask, now, log);
    else await saveMonths(folder, account, ask, now, log);
    log.add(`${account.fileName} done`);
  }
  log.add('ALL DONE');
}

function mergeList(saved, fresh, newName) {
  const freshById = new Map(fresh.map((one) => [one.id, one]));
  const merged = saved.map((one) =>
    freshById.has(one.id)
      ? { ...freshById.get(one.id), fileName: one.fileName }
      : { ...one, gone: true },
  );
  const known = new Set(saved.map(({ id }) => id));
  for (const one of fresh.filter(({ id }) => !known.has(id))) {
    const taken = merged.map(({ fileName }) => fileName);
    merged.push({ ...one, fileName: newName(taken, one) });
  }
  return merged;
}

// The currency code stays last: paid_from.py cuts it off there.
function cardName({ type, currencyCode }, number = 1) {
  return number === 1 ? `${type}-${currencyCode}` : `${type}-${number}-${currencyCode}`;
}

function jarName({ currencyCode }, number) {
  return `jar-${number}-${currencyCode}`;
}

function firstFree(taken, nameOf) {
  let number = 1;
  while (taken.includes(nameOf(number))) number++;
  return nameOf(number);
}

async function saveMonths(folder, { id, fileName }, ask, now, log) {
  let refusals = 0;
  for (const month of monthsBack(now)) {
    const tag = `${fileName} ${month}`;
    const file = join(folder, `${fileName}_${month}.json`);
    const savedAt = savedTime(file);
    if (mustAsk(month, savedAt)) {
      const { rows, refused } = await askMonth(id, month, ask, now);
      log.dropRefusal(tag);
      // An empty file for a refused month tells the next run and download.py that it was asked for.
      if (!refused || savedAt === undefined) writeMonth(file, rows, now);
      log.add(refused ? `${tag} refused ${refused}` : `${tag} ${rows.length}`);
    }
    refusals = log.hasRefusal(tag) ? refusals + 1 : 0;
    if (refusals >= REFUSED_IN_A_ROW) return;
  }
}

/** The bank may still give the rest of a month; when it does not, the saved payments stay. */
async function finishGoneAccount(folder, { id, fileName }, ask, now, log) {
  const prefix = `${fileName}_`;
  const months = readdirSync(folder)
    .filter((name) => name.startsWith(prefix) && name.endsWith('.json'))
    .map((name) => name.slice(prefix.length, -'.json'.length));
  for (const month of months) {
    const file = join(folder, `${prefix}${month}.json`);
    if (!mustAsk(month, savedTime(file))) continue;
    const { rows, refused } = await askMonth(id, month, ask, now);
    if (refused || rows.length === 0) {
      log.add(`${fileName} ${month} kept`);
      continue;
    }
    writeMonth(file, rows, now);
    log.add(`${fileName} ${month} ${rows.length}`);
  }
}

async function askMonth(id, month, ask, now) {
  const from = startOf(month) / 1000;
  let to = Math.min(startOf(month, 1) / 1000 - 1, Math.floor(now.getTime() / 1000));
  const byId = new Map();
  let refused;
  for (;;) {
    const page = await ask(`/personal/statement/${id}/${from}/${to}`);
    if (page.refused) {
      refused = page.refused;
      break;
    }
    for (const payment of page) byId.set(payment.id, payment);
    if (page.length < FULL_PAGE) break;
    to = Math.min(...page.map(({ time }) => time));
  }
  return { rows: [...byId.values()].sort((a, b) => a.time - b.time), refused };
}

/** The lines of refused months outlive a run, so the next one knows where an account begins. */
function openLog(file) {
  let lines = existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => REFUSED_LINE.test(line))
    : [];
  const save = () => writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o600 });
  const isRefusal = (line, tag) => line.startsWith(`${tag} refused `);
  save();
  return {
    hasRefusal: (tag) => lines.some((line) => isRefusal(line, tag)),
    dropRefusal(tag) {
      lines = lines.filter((line) => !isRefusal(line, tag));
    },
    add(line) {
      lines.push(line);
      save();
      console.log(line);
    },
  };
}

function* monthsBack(now) {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  for (;;) {
    const month = day.toISOString().slice(0, 7);
    if (month < FIRST_MONTH) return;
    yield month;
    day.setUTCMonth(day.getUTCMonth() - 1);
  }
}

function startOf(month, monthsLater = 0) {
  const [year, number] = month.split('-').map(Number);
  return Date.UTC(year, number - 1 + monthsLater, 1);
}

function savedTime(file) {
  return statSync(file, { throwIfNoEntry: false })?.mtimeMs;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** The file gets the time that its payments go up to, because a run can go on past the end of a month. */
function writeMonth(file, rows, now) {
  writeJson(file, rows);
  utimesSync(file, now, now);
}

function writeJson(file, value) {
  writeFileSync(`${file}.part`, JSON.stringify(value), { mode: 0o600 });
  renameSync(`${file}.part`, file);
}

function bank(token) {
  let last = 0;
  return async function ask(path) {
    for (let tries = 0; tries < MAX_TRIES; tries++) {
      const wait = last + CALL_EVERY_MS - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      last = Date.now();
      try {
        const response = await fetch(`${API}${path}`, {
          headers: { 'X-Token': token },
          signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
        });
        if (response.ok) return await response.json();
        console.log('  status', response.status);
        if (response.status === 400 || response.status === 403) return { refused: response.status };
      } catch (error) {
        console.log('  network', error.name);
      }
    }
    throw new Error('the bank gave no answer');
  };
}

function privateRoot() {
  const folder = process.env.MONEY_FLOW_PRIVATE;
  if (!folder) return join(import.meta.dirname, '..', '..', 'private');
  return folder.replace(/^~(?=\/|$)/, homedir());
}

if (import.meta.main) {
  const token = process.env.MONOBANK_API_KEY;
  if (!token) {
    console.error('MONOBANK_API_KEY is not set - nothing asked');
    process.exit(1);
  }
  const folder = join(privateRoot(), 'bank', 'monobank');
  mkdirSync(folder, { recursive: true });
  await download(folder, bank(token));
}
