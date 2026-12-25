import { rm } from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import {
  aPaidFrom,
  aRecord,
  anExtraction,
  CARD,
  CASH,
  writeExtraction,
  type FixtureExtraction,
  type FixtureRecord,
} from '../../test/extraction.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { payBill } from '../bills/repository.ts';
import { migrate } from '../db/migrate.ts';
import { createMove } from '../moves/repository.ts';
import { changeRecord } from '../records/repository.ts';
import { listStorages } from '../storages/repository.ts';
import { importChecked } from './checked-import.ts';
import { readExtraction } from './extraction.ts';

const pool = createTestPool();
let alice: TestUser;

const FIRST = 'aaaaaaaaaaaaaaa1';
const SECOND = 'aaaaaaaaaaaaaaa2';
const BY_CARD = { [FIRST]: [CARD.key, 'bank'] } as const;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  await pool.query('TRUNCATE source_files RESTART IDENTITY CASCADE');
  alice = await createTestUser(pool, 'alice');
});

afterAll(async () => {
  await pool.end();
});

function fixtureOf(
  first: Partial<FixtureRecord> = {},
  paidBy: Parameters<typeof aPaidFrom>[1] = BY_CARD,
): FixtureExtraction {
  const fixture = anExtraction();
  fixture.records[0] = aRecord(first);
  return { ...fixture, paidFrom: aPaidFrom(fixture.records, paidBy) };
}

async function load(fixture: FixtureExtraction = fixtureOf()) {
  const dir = await writeExtraction(fixture);
  try {
    const result = await importChecked(pool, 'alice', await readExtraction(dir), {
      dryRun: false,
      acceptLost: false,
      keepBoth: false,
    });
    if (result.kind !== 'loaded') throw new Error(`import answered ${result.kind}`);
    return result.counts;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** The id of a sheet record, and the account that paid it. */
async function paidFrom(extractId: string) {
  const { rows } = await pool.query<{
    id: number;
    account: string | null;
    basis: string | null;
    saving: string | null;
  }>(
    `SELECT r.id, s.name AS account, r.storage_basis AS basis, c.name AS saving FROM records AS r
       JOIN source_cells AS sc ON sc.id = r.source_cell_id
       LEFT JOIN storages AS s ON s.id = r.storage_id
       LEFT JOIN categories AS c ON c.id = r.saving_id
      WHERE sc.extract_id = $1`,
    [extractId],
  );
  return rows[0]!;
}

async function addStorage(name: string, kind = 'bank_account'): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    'INSERT INTO storages (user_id, name, kind) VALUES ($1, $2, $3) RETURNING id',
    [alice.id, name, kind],
  );
  return rows[0]!.id;
}

async function addAppSpend(bankRef: string | null): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label, bank_ref)
     VALUES ($1, '2026-03-20', '2026-03-16', '2026-04-15', 4200, 'UAH', 'spend', 'ZZ-app', $2) RETURNING id`,
    [alice.id, bankRef],
  );
  return rows[0]!.id;
}

async function appSpend(id: number) {
  const { rows } = await pool.query<{ account: string | null; basis: string | null }>(
    `SELECT s.name AS account, r.storage_basis AS basis FROM records AS r
       LEFT JOIN storages AS s ON s.id = r.storage_id WHERE r.id = $1`,
    [id],
  );
  return rows[0];
}

/** Changes only the account of a sheet record, as the record page does. */
async function choose(extractId: string, storageId: number | null): Promise<void> {
  const { id } = await paidFrom(extractId);
  const { rows } = await pool.query<{ category: string | null; labels: string[] }>(
    `SELECT c.name AS category,
            ARRAY(SELECT t.name FROM record_tags AS rt JOIN tags AS t ON t.id = rt.tag_id WHERE rt.record_id = r.id) AS labels
       FROM records AS r LEFT JOIN categories AS c ON c.id = r.category_id WHERE r.id = $1`,
    [id],
  );
  const result = await changeRecord(pool, alice.id, id, { ...rows[0]!, correction: { storageId } });
  expect(result.kind).toBe('changed');
}

const storages = () => listStorages(pool, alice.id);

describe('the accounts of an import', () => {
  it('give each spend its account, and two imports give the same with no second account', async () => {
    const expected = {
      paidFrom: { bank: 1, guess: 1, chosen: 0, saving: 0, none: 0 },
      accountsMatchedByName: 0,
    };
    expect(await load()).toMatchObject(expected);
    const made = await storages();
    expect(await load()).toMatchObject(expected);

    expect(await paidFrom(FIRST)).toMatchObject({ account: 'ZZ-Card', basis: 'bank' });
    expect(await paidFrom(SECOND)).toMatchObject({ account: 'ZZ-Wallet', basis: 'guess' });
    expect(made.map(({ name, kind }) => [name, kind])).toEqual([
      ['ZZ-Card', 'bank_account'],
      ['ZZ-Wallet', 'wallet'],
    ]);
    expect(await storages()).toEqual(made);
  });

  it('leave a spend with no known account without one, and an income too', async () => {
    const counts = await load(fixtureOf({}, { [FIRST]: [null, null], [SECOND]: [null, null] }));

    expect(counts.paidFrom).toEqual({ bank: 0, guess: 0, chosen: 0, saving: 0, none: 2 });
    expect(await paidFrom('aaaaaaaaaaaaaaa3')).toMatchObject({ account: null, basis: null });
  });

  it('archive an account that is closed at the bank', async () => {
    const fixture = fixtureOf();
    fixture.paidFrom!.accounts = [{ ...CARD, closed: true }, CASH];
    await load(fixture);

    const archived = (await storages()).filter((storage) => storage.archived);
    expect(archived.map((storage) => storage.name)).toEqual(['ZZ-Card']);
  });

  it('find a renamed account again', async () => {
    await load();
    await pool.query(`UPDATE storages SET name = 'ЗЗ-Моя картка' WHERE name = 'ZZ-Card'`);
    await load();

    expect(await paidFrom(FIRST)).toMatchObject({ account: 'ЗЗ-Моя картка' });
    expect(await storages()).toHaveLength(2);
  });

  it('take over your account of the same name in any case, with its opening balance', async () => {
    const card = await addStorage('zz-CARD');
    await addStorage('ZZ-card', 'other');
    await pool.query(
      `INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor) VALUES ($1, $2, 'UAH', 700)`,
      [alice.id, card],
    );

    expect((await load()).accountsMatchedByName).toBe(1);

    expect(await paidFrom(FIRST)).toMatchObject({ account: 'zz-CARD' });
    const found = (await storages()).find((storage) => storage.id === card);
    expect(JSON.stringify(found)).toContain('700');
    expect((await load()).accountsMatchedByName).toBe(0);
  });

  it('are kept apart for two users with accounts of one name', async () => {
    const bob = await createTestUser(pool, 'bob');
    await pool.query(
      `INSERT INTO storages (user_id, name, kind) VALUES ($1, 'ZZ-Card', 'bank_account')`,
      [bob.id],
    );

    await addStorage('ZZ-Card');

    expect((await load()).accountsMatchedByName).toBe(1);
    const { rows } = await pool.query('SELECT bank_key FROM storages WHERE user_id = $1', [bob.id]);
    expect(rows).toEqual([{ bank_key: null }]);
  });
});

describe('the balances of the banks', () => {
  function withBalance(amountMinor: number, asOf: string): FixtureExtraction {
    const fixture = fixtureOf();
    const balance = { currency: 'UAH', amountMinor, asOf };
    fixture.paidFrom!.accounts = [{ ...CARD, balance }, CASH];
    return fixture;
  }

  async function balancesOf(name: string) {
    return (await storages()).find((storage) => storage.name === name)?.balances;
  }

  /** An amount that the user counted when the app still had a way to do so. */
  async function count(name: string, amountMinor: number, today: string): Promise<void> {
    const id = (await storages()).find((storage) => storage.name === name)!.id;
    await pool.query(
      `INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor, as_of, from_bank)
       VALUES ($1, $2, 'UAH', $3, $4, FALSE)
       ON CONFLICT (storage_id, currency) DO UPDATE
         SET amount_minor = EXCLUDED.amount_minor, as_of = EXCLUDED.as_of, from_bank = FALSE`,
      [alice.id, id, amountMinor, today],
    );
  }

  it('come with the first import, and none for the wallet', async () => {
    const counts = await load(withBalance(50000, '2026-03-20'));

    expect(counts.bankBalances).toEqual({ set: 1, kept: 0 });
    expect(await balancesOf('ZZ-Card')).toEqual([
      { currency: 'UAH', amountMinor: 50000, asOf: '2026-03-20', fromBank: true },
    ]);
    expect(await balancesOf('ZZ-Wallet')).toEqual([]);
  });

  it.each([
    ['the same figure', 50000, '2026-03-20', 50000],
    ['a figure of a later day', 40000, '2026-03-21', 40000],
    ['another figure of the same day', 45000, '2026-03-20', 45000],
    ['a figure of an earlier day', 60000, '2026-03-19', 50000],
  ])('after %s hold the newest one', async (_what, amountMinor, asOf, expected) => {
    await load(withBalance(50000, '2026-03-20'));

    const counts = await load(withBalance(amountMinor, asOf));

    const isSet = amountMinor === expected && amountMinor !== 50000;
    expect(counts.bankBalances).toEqual(isSet ? { set: 1, kept: 0 } : { set: 0, kept: 1 });
    expect((await balancesOf('ZZ-Card'))?.[0]?.amountMinor).toBe(expected);
  });

  it.each([
    ['stays when it is of the last day of the bank', '2026-03-20', 900],
    ['gives way to a later figure of the bank', '2026-03-19', 50000],
  ])('your own count %s', async (_what, today, expected) => {
    await load();
    await count('ZZ-Card', 900, today);

    await load(withBalance(50000, '2026-03-20'));

    expect((await balancesOf('ZZ-Card'))?.[0]?.amountMinor).toBe(expected);
  });

  it('leave an amount that you typed with no day', async () => {
    const card = await addStorage('ZZ-Card');
    await pool.query(
      `INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor) VALUES ($1, $2, 'UAH', 700)`,
      [alice.id, card],
    );

    expect((await load(withBalance(50000, '2026-03-20'))).bankBalances).toEqual({
      set: 0,
      kept: 1,
    });
    expect((await balancesOf('ZZ-Card'))?.[0]?.amountMinor).toBe(700);
  });

  it('go down with a spend that you type for a later day, also after the next import', async () => {
    await load(withBalance(50000, '2026-03-20'));
    const spend = await addAppSpend(null);
    await pool.query(
      `UPDATE records SET occurred_on = '2026-03-21',
              storage_id = (SELECT id FROM storages WHERE name = 'ZZ-Card') WHERE id = $1`,
      [spend],
    );
    await load(withBalance(50000, '2026-03-20'));

    expect((await balancesOf('ZZ-Card'))?.[0]?.amountMinor).toBe(45800);
  });

  it('make an account that paid nothing', async () => {
    const fixture = withBalance(50000, '2026-03-20');
    const balance = { currency: 'USD', amountMinor: 0, asOf: '2026-03-20' };
    fixture.paidFrom!.accounts.push({ ...CARD, key: 'zz-card-840', name: 'ZZ-Dollars', balance });

    expect((await load(fixture)).bankBalances).toEqual({ set: 2, kept: 0 });
    expect(await balancesOf('ZZ-Dollars')).toEqual([
      { currency: 'USD', amountMinor: 0, asOf: '2026-03-20', fromBank: true },
    ]);
  });
});

describe('the balance of the wallet', () => {
  const COUNTED = '2026-03-18';

  function withCount() {
    const fixture = anExtraction();
    fixture.records[0] = aRecord({ id: FIRST, date: COUNTED, amount: '1' });
    fixture.records[1] = { ...fixture.records[1]!, date: '2026-03-20', amount: '20' };
    const paidFrom = aPaidFrom(fixture.records);
    const balance = { currency: 'UAH', amountMinor: 50000, asOf: COUNTED };
    paidFrom.accounts = [CARD, { ...CASH, balance }];
    return { ...fixture, paidFrom };
  }

  async function wallet() {
    return (await storages()).find((storage) => storage.name === 'ZZ-Wallet')!;
  }

  async function addToWallet(day: string, amountMinor: number): Promise<void> {
    await pool.query(
      `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label, storage_id)
       VALUES ($1, $2, '2026-03-16', '2026-04-15', $3, 'UAH', 'spend', 'ZZ-app', $4)`,
      [alice.id, day, amountMinor, (await wallet()).id],
    );
  }

  it('is the count less the cash spends of the sheets after its day', async () => {
    await load(withCount());

    expect((await wallet()).balances).toEqual([
      { currency: 'UAH', amountMinor: 48000, asOf: COUNTED, fromBank: true },
    ]);
  });

  it('takes a spend with no day for one of the start of its period', async () => {
    const fixture = withCount();
    fixture.records[1] = {
      ...fixture.records[1]!,
      date: null,
      period_start: '2026-04-16',
      period_end: '2026-05-15',
    };
    fixture.paidFrom.records = aPaidFrom(fixture.records).records;
    await load(fixture);

    expect((await wallet()).balances[0]?.amountMinor).toBe(48000);
  });

  it('goes down once with a spend that you type, before and after the next import', async () => {
    await load(withCount());
    await addToWallet('2026-03-20', 700);
    expect((await wallet()).balances[0]?.amountMinor).toBe(47300);

    expect((await load(withCount())).bankBalances).toEqual({ set: 0, kept: 1 });
    expect((await wallet()).balances[0]?.amountMinor).toBe(47300);
  });

  it('does not take off a sheet spend that you moved to another account', async () => {
    await load(withCount());
    await choose(SECOND, await addStorage('ZZ-mine'));
    await load(withCount());

    expect((await wallet()).balances[0]?.amountMinor).toBe(50000);
  });

  it.each([
    ['of a day that the bank gave is in the balance already', '2026-03-25', 48000],
    ['of a later day goes in', '2026-03-26', 48900],
  ])('cash that you moved in from a bank %s', async (_what, day, expected) => {
    const fixture = withCount();
    const card = { currency: 'UAH', amountMinor: 90000, asOf: '2026-03-25' };
    fixture.paidFrom.accounts[0] = { ...CARD, balance: card };
    await load(fixture);
    const cardId = (await storages()).find((storage) => storage.name === 'ZZ-Card')!.id;
    await createMove(pool, alice.id, {
      occurredOn: day,
      from: { storageId: cardId, amountMinor: -900, currency: 'UAH' },
      to: { storageId: (await wallet()).id, amountMinor: 900, currency: 'UAH' },
    });
    expect((await wallet()).balances[0]?.amountMinor).toBe(expected);

    await load(fixture);
    expect((await wallet()).balances[0]?.amountMinor).toBe(expected);
  });

  it('goes up by hryvnias that you got for dollars of a bank', async () => {
    const fixture = withCount();
    const dollars = { currency: 'USD', amountMinor: 90000, asOf: '2026-03-25' };
    fixture.paidFrom.accounts[0] = { ...CARD, balance: dollars };
    await load(fixture);
    const cardId = (await storages()).find((storage) => storage.name === 'ZZ-Card')!.id;
    await createMove(pool, alice.id, {
      occurredOn: '2026-03-20',
      from: { storageId: cardId, amountMinor: -100, currency: 'USD' },
      to: { storageId: (await wallet()).id, amountMinor: 4000, currency: 'UAH' },
    });

    expect((await wallet()).balances[0]?.amountMinor).toBe(52000);
  });
});

describe('your own word on the account of a sheet record', () => {
  it('stays after an import', async () => {
    await load();
    const mine = await addStorage('ZZ-mine');
    await choose(SECOND, mine);
    await choose(FIRST, null);

    const counts = await load();

    expect(counts).toMatchObject({
      lostMarks: [],
      paidFrom: { bank: 0, guess: 0, chosen: 1, saving: 0, none: 1 },
    });
    expect(await paidFrom(SECOND)).toMatchObject({ account: 'ZZ-mine', basis: 'chosen' });
    expect(await paidFrom(FIRST)).toMatchObject({ account: null, basis: 'cleared' });
  });

  it('stays when the bank comparison wrote no file', async () => {
    await load();
    await choose(SECOND, await addStorage('ZZ-mine'));
    await load(anExtraction());

    expect(await paidFrom(SECOND)).toMatchObject({ account: 'ZZ-mine', basis: 'chosen' });
    expect(await paidFrom(FIRST)).toMatchObject({ account: null, basis: null });
  });

  it('gives way when the sheet moves the spend into a saving', async () => {
    await load();
    await choose(FIRST, await addStorage('ZZ-mine'));
    await load(fixtureOf({ category: 'savings:ZZ-Car' }));

    const now = await paidFrom(FIRST);
    expect(now).toMatchObject({ account: null, basis: null, saving: 'savings:ZZ-Car' });
  });

  it('gives way when the sheet turns the spend into a planned bill', async () => {
    await load();
    await choose(FIRST, await addStorage('ZZ-mine'));
    await load(fixtureOf({ direction: 'planned' }));

    expect(await paidFrom(FIRST)).toMatchObject({ account: null, basis: null });
  });
});

describe('a bill that you paid in the app', () => {
  it.each([
    ['with no account has none', null],
    ['keeps the account that you named', 'ZZ-mine'],
  ])('%s after two imports', async (_, name) => {
    const planned = fixtureOf({ direction: 'planned' });
    await load(planned);
    const storageId = name === null ? null : await addStorage(name);
    const { id } = await paidFrom(FIRST);
    await payBill(pool, alice.id, id, { paidOn: '2026-03-21', storageId, saving: null });
    const before = await storages();

    await load(planned);
    await load(planned);

    expect(await paidFrom(FIRST)).toMatchObject({ account: name, basis: null });
    expect(await storages()).toEqual(before);
  });
});

describe('the account of a record added in the app', () => {
  function withBankRow(bankRef: string, account: string, basis: string) {
    const fixture = fixtureOf();
    fixture.paidFrom!.bankRows = [{ bankRef, account, basis }];
    return fixture;
  }

  it('comes from the payment that the record was added from, never for a typed record', async () => {
    const fromBank = await addAppSpend('zz-ref');
    const typed = await addAppSpend(null);

    const counts = await load(withBankRow('zz-ref', CARD.key, 'bank'));

    expect(await appSpend(fromBank)).toEqual({ account: 'ZZ-Card', basis: 'bank' });
    expect(await appSpend(typed)).toEqual({ account: null, basis: null });
    expect(counts.paidFrom).toEqual({ bank: 2, guess: 1, chosen: 0, saving: 0, none: 1 });
  });

  it('is cash when you said so later', async () => {
    const id = await addAppSpend('zz-ref');
    await load(withBankRow('zz-ref', CARD.key, 'bank'));
    await load(withBankRow('zz-ref', CASH.key, 'chosen'));

    expect(await appSpend(id)).toEqual({ account: 'ZZ-Wallet', basis: 'chosen' });
  });

  it('is not written again when nothing about it changed', async () => {
    const id = await addAppSpend('zz-ref');
    await load(withBankRow('zz-ref', CARD.key, 'bank'));
    const versionOf = async () =>
      (await pool.query<{ version: number }>('SELECT version FROM records WHERE id = $1', [id]))
        .rows[0]!.version;
    const version = await versionOf();

    await load(withBankRow('zz-ref', CARD.key, 'bank'));

    expect(await versionOf()).toBe(version);
  });

  it('stays as you set it in the app, no account too', async () => {
    const [named, cleared, added] = [
      await addAppSpend('zz-1'),
      await addAppSpend('zz-2'),
      await addAppSpend('zz-3'),
    ];
    const mine = await addStorage('ZZ-mine');
    const change = { category: null, labels: [] };
    await changeRecord(pool, alice.id, named, { ...change, correction: { storageId: mine } });
    await changeRecord(pool, alice.id, cleared, { ...change, correction: { storageId: null } });
    await pool.query('UPDATE records SET storage_id = $1 WHERE id = $2', [mine, added]);
    const fixture = fixtureOf();
    fixture.paidFrom!.bankRows = ['zz-1', 'zz-2', 'zz-3'].map((bankRef) => ({
      bankRef,
      account: CARD.key,
      basis: 'bank',
    }));

    await load(fixture);

    expect(await appSpend(named)).toEqual({ account: 'ZZ-mine', basis: 'chosen' });
    expect(await appSpend(cleared)).toEqual({ account: null, basis: 'cleared' });
    expect(await appSpend(added)).toEqual({ account: 'ZZ-mine', basis: null });
  });
});
