import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { download, mergeAccounts, mustAsk } from '../fetch.mjs';

const at = (text) => Date.parse(text);

const card = (id, type = 'black', currencyCode = 980) => ({ id, type, currencyCode, balance: 100 });
const jar = (id, currencyCode = 980) => ({ id, currencyCode, balance: 100 });
const names = (list) => list.map(({ id, fileName }) => [id, fileName]);

describe('mustAsk', () => {
  it('asks again for a month that was saved before it ended', () => {
    assert.equal(mustAsk('2026-12', at('2026-12-23T08:00:00Z')), true);
    assert.equal(mustAsk('2026-12', at('2026-12-31T23:59:59Z')), true);
  });

  it('does not ask for a month that was saved after its end', () => {
    assert.equal(mustAsk('2026-11', at('2026-12-01T00:00:00Z')), false);
    assert.equal(mustAsk('2025-12', at('2026-01-01T00:00:00Z')), false);
  });

  it('asks for a month with no file', () => {
    assert.equal(mustAsk('2020-01', undefined), true);
  });
});

describe('mergeAccounts', () => {
  const fresh = { accounts: [card('a'), card('b', 'white')], jars: [jar('j1'), jar('j2')] };

  it("gives a saved list with no file names today's names, and is steady after that", () => {
    const first = mergeAccounts(fresh, fresh);

    assert.deepEqual(names(first.accounts), [
      ['a', 'black-980'],
      ['b', 'white-980'],
    ]);
    assert.deepEqual(names(first.jars), [
      ['j1', 'jar-1-980'],
      ['j2', 'jar-2-980'],
    ]);
    assert.deepEqual(mergeAccounts(first, fresh), first);
  });

  it('keeps a closed jar as gone, and the next jar keeps its own name', () => {
    const merged = mergeAccounts(fresh, { ...fresh, jars: [jar('j2')] });

    assert.deepEqual(names(merged.jars), [
      ['j1', 'jar-1-980'],
      ['j2', 'jar-2-980'],
    ]);
    assert.deepEqual(
      merged.jars.map(({ gone }) => gone),
      [true, undefined],
    );
  });

  it('puts a new jar at the end, also when the bank lists it first', () => {
    const merged = mergeAccounts(fresh, { ...fresh, jars: [jar('j3', 840), ...fresh.jars] });

    assert.deepEqual(names(merged.jars).at(-1), ['j3', 'jar-3-840']);
  });

  it('gives a second card of one type and currency its own name', () => {
    const merged = mergeAccounts(fresh, { ...fresh, accounts: [card('c'), ...fresh.accounts] });

    assert.deepEqual(names(merged.accounts).at(-1), ['c', 'black-2-980']);
  });

  it('takes the new balance of a saved account', () => {
    const merged = mergeAccounts(fresh, {
      ...fresh,
      accounts: [{ ...card('a'), balance: 7 }, fresh.accounts[1]],
    });

    assert.equal(merged.accounts[0].balance, 7);
  });

  it('takes an account that comes back as an open one', () => {
    const closed = mergeAccounts(fresh, { ...fresh, jars: [] });

    assert.deepEqual(mergeAccounts(closed, fresh), mergeAccounts(fresh, fresh));
  });
});

describe('download', () => {
  const now = new Date('2026-03-10T10:00:00Z');
  const row = (id, day, amount = -100) => ({ id, time: at(`${day}T10:00:00Z`) / 1000, amount });
  let folder;
  let calls;
  let refuseBefore;
  let answers;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'zz-monobank-'));
    calls = [];
    refuseBefore = '2026-01';
    answers = {
      '/personal/client-info': { name: 'ZZ-Me', accounts: [card('a')], jars: [jar('j1')] },
    };
  });

  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  async function ask(path) {
    if (answers[path]) return answers[path];
    const [, , , id, from] = path.split('/');
    const month = new Date(Number(from) * 1000).toISOString().slice(0, 7);
    calls.push(`${id} ${month}`);
    return answers[`${id} ${month}`] ?? (month < refuseBefore ? { refused: 400 } : []);
  }

  const read = (name) => JSON.parse(readFileSync(join(folder, name), 'utf8'));
  const log = () => readFileSync(join(folder, 'fetch.log'), 'utf8').trimEnd().split('\n');

  function save(name, rows, savedAt) {
    writeFileSync(join(folder, name), JSON.stringify(rows));
    utimesSync(join(folder, name), new Date(savedAt), new Date(savedAt));
  }

  it('saves the list and each month until the bank refuses three in a row', async () => {
    answers['a 2026-02'] = [row('p2', '2026-02-03'), row('p1', '2026-02-01')];

    await download(folder, ask, now);

    assert.equal(read('client-info.json').accounts[0].fileName, 'black-980');
    assert.deepEqual(
      read('black-980_2026-02.json').map(({ id }) => id),
      ['p1', 'p2'],
    );
    assert.deepEqual(
      calls.filter((call) => call.startsWith('a ')),
      ['a 2026-03', 'a 2026-02', 'a 2026-01', 'a 2025-12', 'a 2025-11', 'a 2025-10'],
    );
    assert.ok(log().includes('black-980 2025-12 refused 400'));
    assert.ok(log().includes('black-980 done'));
    assert.equal(log().at(-1), 'ALL DONE');
  });

  it('asks a second time only for the current month and for one that was saved too early', async () => {
    await download(folder, ask, now);
    save('black-980_2026-02.json', [row('p1', '2026-02-01')], '2026-02-20T10:00:00Z');
    answers['a 2026-02'] = [row('p1', '2026-02-01'), row('p2', '2026-02-27')];
    calls = [];

    await download(folder, ask, now);

    assert.deepEqual(calls, ['a 2026-03', 'a 2026-02', 'j1 2026-03']);
    assert.equal(read('black-980_2026-02.json').length, 2);
    assert.ok(log().includes('black-980 2025-12 refused 400'));
  });

  it('asks again for a month when the run that saved it went on past its end', async () => {
    await download(folder, ask, new Date('2026-02-28T23:50:00Z'));
    calls = [];

    await download(folder, ask, now);

    assert.ok(calls.includes('a 2026-02'));
  });

  it('reads the rest of a month that is longer than one page', async () => {
    const page = Array.from({ length: 500 }, (_, i) => ({ id: `p${i}`, time: 9_000 - i }));
    const pages = [page, [page.at(-1), { id: 'last', time: 8_000 }]];
    const askPages = async (path) =>
      path.includes('/statement/a/') && calls.push(path) <= 2 ? pages.shift() : ask(path);

    await download(folder, askPages, now);

    assert.equal(read('black-980_2026-03.json').length, 501);
  });

  it('keeps the payments of a month that the bank now refuses, and says so', async () => {
    await download(folder, ask, now);
    save('black-980_2026-02.json', [row('p1', '2026-02-01')], '2026-02-20T10:00:00Z');
    answers['a 2026-02'] = { refused: 400 };

    await download(folder, ask, now);

    assert.equal(read('black-980_2026-02.json').length, 1);
    assert.ok(log().includes('black-980 2026-02 refused 400'));

    answers['a 2026-02'] = [row('p1', '2026-02-01')];
    await download(folder, ask, now);

    assert.ok(!log().some((line) => line.startsWith('black-980 2026-02 refused')));
  });

  for (const [what, answer] of [
    ['refuses', { refused: 400 }],
    ['gives as empty', []],
  ]) {
    it(`asks a gone account only for a month saved too early, and keeps one the bank ${what}`, async () => {
      await download(folder, ask, now);
      save('jar-1-980_2026-02.json', [row('p1', '2026-02-01')], '2026-02-20T10:00:00Z');
      save('jar-1-980_2026-03.json', [], '2026-04-02T10:00:00Z');
      answers['/personal/client-info'] = { name: 'ZZ-Me', accounts: [card('a')], jars: [] };
      answers['j1 2026-02'] = answer;
      calls = [];

      await download(folder, ask, new Date('2026-04-10T10:00:00Z'));

      assert.deepEqual(
        calls.filter((call) => call.startsWith('j1 ')),
        ['j1 2026-02'],
      );
      assert.equal(read('jar-1-980_2026-02.json').length, 1);
      assert.ok(log().includes('jar-1-980 2026-02 kept'));
      assert.ok(!log().some((line) => line.startsWith('jar-1-980 2026-02 refused')));
      assert.ok(log().includes('jar-1-980 done'));
    });
  }

  it('takes the end from the log of an earlier run, so a stopped run does not look whole', async () => {
    await download(folder, ask, now);
    const stops = async (path) => {
      if (path.includes('/statement/')) throw new Error('gave up');
      return ask(path);
    };

    await assert.rejects(download(folder, stops, now), /gave up/);

    assert.ok(!log().includes('ALL DONE'));
    assert.ok(!log().includes('black-980 done'));
  });

  it('changes nothing when the bank refuses the key or lists no account', async () => {
    for (const answer of [{ refused: 403 }, { name: 'ZZ-Me' }, { name: 'ZZ-Me', accounts: [] }]) {
      answers['/personal/client-info'] = answer;
      await assert.rejects(download(folder, ask, now));
    }

    assert.deepEqual(readdirSync(folder), []);
    assert.equal(existsSync(join(folder, 'fetch.log')), false);
  });
});
