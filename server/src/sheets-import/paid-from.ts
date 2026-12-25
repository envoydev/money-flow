import type pg from 'pg';
import type { StorageBasis } from '../records/account.ts';
import { RECORD_DAY, SIGNED_AMOUNT, WALLET_KEY, type StorageKind } from '../storages/repository.ts';

/** What `tools.bank.compare` found out about the accounts that paid the spends. */
export interface PaidFrom {
  readonly accounts: readonly BankAccount[];
  /** One for each spend of the extraction. */
  readonly spends: readonly PaidSpend[];
  /** The payments that the app may hold as records. */
  readonly bankRows: readonly PaidBankRow[];
}

export interface BankAccount {
  readonly key: string;
  readonly name: string;
  readonly kind: StorageKind;
  readonly closed: boolean;
  readonly balance: BankBalance | null;
}

/** The user's own money on an account at the end of a day; below 0 for a debt. */
export interface BankBalance {
  readonly currency: string;
  readonly amountMinor: number;
  readonly asOf: string;
}

export interface PaidSpend {
  readonly recordId: string;
  readonly account: string | null;
  readonly basis: 'bank' | 'guess' | null;
}

export interface PaidBankRow {
  readonly bankRef: string;
  readonly account: string;
  readonly basis: 'bank' | 'chosen';
}

/** The account that the user named, or cleared, on a sheet record. */
export interface ChosenAccount {
  readonly extract_id: string;
  readonly storage_id: number | null;
  readonly storage_basis: 'chosen' | 'cleared';
}

/** The spends of a user by who says what paid them. */
export interface PaidFromCounts {
  readonly bank: number;
  readonly guess: number;
  readonly chosen: number;
  readonly saving: number;
  readonly none: number;
}

export interface AccountCounts {
  /** Accounts of the user that got a key of the banks because they had its name. */
  readonly matchedByName: number;
  readonly balances: { readonly set: number; readonly kept: number };
}

interface NamedAccount {
  readonly recordId: number;
  readonly storageId: number | null;
  readonly basis: StorageBasis;
}

export async function readChosenAccounts(
  client: pg.PoolClient,
  userId: number,
): Promise<ChosenAccount[]> {
  const { rows } = await client.query<ChosenAccount>(
    `SELECT sc.extract_id, r.storage_id, r.storage_basis
       FROM records AS r
       JOIN source_cells AS sc ON sc.id = r.source_cell_id
      WHERE r.user_id = $1 AND r.storage_basis IN ('chosen', 'cleared')`,
    [userId],
  );
  return rows;
}

/** Fills only a record that nothing else has paid, so the first word on it stays. */
async function nameAccounts(
  client: pg.PoolClient,
  userId: number,
  named: readonly NamedAccount[],
): Promise<void> {
  if (named.length === 0) return;
  await client.query(
    `UPDATE records AS r
        SET storage_id = k.storage_id, storage_basis = k.basis
       FROM unnest($2::bigint[], $3::bigint[], $4::text[]) AS k (record_id, storage_id, basis)
      WHERE r.id = k.record_id AND r.user_id = $1
        AND r.direction IN ('income', 'spend', 'transfer')
        AND r.storage_id IS NULL AND r.storage_basis IS NULL
        AND r.saving_id IS NULL AND r.paid_on IS NULL`,
    [
      userId,
      named.map((n) => n.recordId),
      named.map((n) => n.storageId),
      named.map((n) => n.basis),
    ],
  );
}

export async function keepChosenAccounts(
  client: pg.PoolClient,
  userId: number,
  chosen: readonly ChosenAccount[],
  recordIdOf: (extractId: string) => number,
): Promise<void> {
  await nameAccounts(
    client,
    userId,
    chosen.map((c) => ({
      recordId: recordIdOf(c.extract_id),
      storageId: c.storage_id,
      basis: c.storage_basis,
    })),
  );
}

/** Finds each account by its key, else by its name among the accounts with no key, else makes it. */
async function ensureAccounts(
  client: pg.PoolClient,
  userId: number,
  accounts: readonly BankAccount[],
): Promise<{ readonly idOf: ReadonlyMap<string, number>; readonly matchedByName: number }> {
  const keys = accounts.map((account) => account.key);
  const names = accounts.map((account) => account.name);
  const { rowCount } = await client.query(
    `UPDATE storages AS s
        SET bank_key = found.key, updated_at = now(), version = s.version + 1
       FROM (SELECT DISTINCT ON (a.key) a.key, own.id
               FROM unnest($2::text[], $3::text[]) AS a (key, name)
               JOIN storages AS own ON own.user_id = $1 AND own.bank_key IS NULL
                                   AND lower(own.name) = lower(a.name)
              WHERE NOT EXISTS (SELECT 1 FROM storages AS known
                                 WHERE known.user_id = $1 AND known.bank_key = a.key)
              ORDER BY a.key, own.name = a.name DESC, own.id) AS found
      WHERE s.user_id = $1 AND s.id = found.id`,
    [userId, keys, names],
  );
  await client.query(
    `INSERT INTO storages (user_id, name, kind, bank_key, archived_at)
     SELECT $1, a.name, a.kind, a.key, CASE WHEN a.closed THEN now() END
       FROM unnest($2::text[], $3::text[], $4::text[], $5::boolean[]) AS a (key, name, kind, closed)
     ON CONFLICT (user_id, bank_key) DO NOTHING`,
    [userId, keys, names, accounts.map((a) => a.kind), accounts.map((a) => a.closed)],
  );
  const { rows } = await client.query<{ key: string; id: number }>(
    'SELECT bank_key AS key, id FROM storages WHERE user_id = $1 AND bank_key = ANY($2::text[])',
    [userId, keys],
  );
  return { idOf: new Map(rows.map((row) => [row.key, row.id])), matchedByName: rowCount ?? 0 };
}

// The wallet starts from a count, and no later figure of a bank holds the cash spends of the sheets, so
// they come off here.
const WALLET_SPENDS = `
  SELECT SUM(${SIGNED_AMOUNT})
    FROM records AS r JOIN storages AS wallet ON wallet.id = r.storage_id
   WHERE wallet.bank_key = '${WALLET_KEY}'
     AND r.user_id = $1 AND r.storage_id = b.storage_id AND r.currency = b.currency
     AND r.storage_basis IS NOT NULL AND COALESCE(${RECORD_DAY}, r.period_start) > b.as_of`;

/** The newest day wins; an amount that the user typed with no day always stays. */
async function setBankBalances(
  client: pg.PoolClient,
  userId: number,
  accounts: readonly BankAccount[],
  storageIdOf: (key: string) => number,
): Promise<AccountCounts['balances']> {
  const found = accounts.flatMap(({ key, balance }) =>
    balance === null ? [] : [{ ...balance, storageId: storageIdOf(key) }],
  );
  const { rowCount } = await client.query(
    `INSERT INTO storage_openings AS o (user_id, storage_id, currency, amount_minor, as_of, from_bank)
     SELECT $1, b.storage_id, b.currency, b.amount_minor + COALESCE((${WALLET_SPENDS}), 0), b.as_of, TRUE
       FROM unnest($2::bigint[], $3::text[], $4::bigint[], $5::date[])
              AS b (storage_id, currency, amount_minor, as_of)
     ON CONFLICT (storage_id, currency) DO UPDATE
       SET amount_minor = EXCLUDED.amount_minor,
           as_of = EXCLUDED.as_of,
           from_bank = TRUE,
           updated_at = now()
     WHERE o.as_of < EXCLUDED.as_of
        OR (o.from_bank AND o.as_of = EXCLUDED.as_of AND o.amount_minor <> EXCLUDED.amount_minor)`,
    [
      userId,
      found.map((b) => b.storageId),
      found.map((b) => b.currency),
      found.map((b) => b.amountMinor),
      found.map((b) => b.asOf),
    ],
  );
  const set = rowCount ?? 0;
  return { set, kept: found.length - set };
}

/** The import may write its own earlier word again; an account or 'No account' of the user stays. */
async function nameBankRows(
  client: pg.PoolClient,
  userId: number,
  bankRows: readonly PaidBankRow[],
  storageIdOf: (key: string) => number,
): Promise<void> {
  await client.query(
    `UPDATE records AS r
        SET storage_id = k.storage_id, storage_basis = k.basis, updated_at = now(), version = r.version + 1
       FROM unnest($2::text[], $3::bigint[], $4::text[]) AS k (bank_ref, storage_id, basis)
      WHERE r.user_id = $1 AND r.bank_ref = k.bank_ref AND r.direction = 'spend'
        AND r.saving_id IS NULL
        AND (r.storage_basis = 'bank' OR (r.storage_basis IS NULL AND r.storage_id IS NULL))
        AND (r.storage_id, r.storage_basis) IS DISTINCT FROM (k.storage_id, k.basis)`,
    [
      userId,
      bankRows.map((row) => row.bankRef),
      bankRows.map((row) => storageIdOf(row.account)),
      bankRows.map((row) => row.basis),
    ],
  );
}

/** Names the account of each spend that has none yet, and sets the balances of the banks and the wallet. */
export async function namePaidFrom(
  client: pg.PoolClient,
  userId: number,
  { accounts, spends, bankRows }: PaidFrom,
  recordIdOf: (extractId: string) => number,
): Promise<AccountCounts> {
  const { idOf, matchedByName } = await ensureAccounts(client, userId, accounts);
  const storageIdOf = (key: string): number => {
    const id = idOf.get(key);
    if (id === undefined) throw new Error('an account of the banks was not saved');
    return id;
  };
  const named = spends.flatMap(({ recordId, account, basis }) =>
    account === null || basis === null
      ? []
      : [{ recordId: recordIdOf(recordId), storageId: storageIdOf(account), basis }],
  );
  await nameAccounts(client, userId, named);
  await nameBankRows(client, userId, bankRows, storageIdOf);
  return {
    matchedByName,
    balances: await setBankBalances(client, userId, accounts, storageIdOf),
  };
}

export async function countPaidFrom(
  client: pg.PoolClient,
  userId: number,
): Promise<PaidFromCounts> {
  const { rows } = await client.query<PaidFromCounts>(
    `SELECT count(*) FILTER (WHERE storage_basis = 'bank') AS bank,
            count(*) FILTER (WHERE storage_basis = 'guess') AS guess,
            count(*) FILTER (WHERE storage_id IS NOT NULL
                               AND storage_basis IS DISTINCT FROM 'bank'
                               AND storage_basis IS DISTINCT FROM 'guess') AS chosen,
            count(*) FILTER (WHERE saving_id IS NOT NULL) AS saving,
            count(*) FILTER (WHERE storage_id IS NULL AND saving_id IS NULL) AS none
       FROM records
      WHERE user_id = $1 AND direction = 'spend'`,
    [userId],
  );
  return rows[0]!;
}
