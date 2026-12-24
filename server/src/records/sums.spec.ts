import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { createTestUser } from '../../test/users.ts';
import { migrate } from '../db/migrate.ts';
import { createRecord, type NewRecord } from './repository.ts';
import { type CurrencySums, summarize, summarizeByLabel } from './sums.ts';

const SAVING = 'savings:ZZ';
const pool = createTestPool();
let userId: number;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  userId = (await createTestUser(pool, 'alice')).id;
  await pool.query('INSERT INTO categories (user_id, name) VALUES ($1, $2)', [userId, SAVING]);
});

afterAll(async () => {
  await pool.end();
});

async function add(record: Partial<NewRecord>): Promise<void> {
  const result = await createRecord(pool, userId, {
    occurredOn: '2026-11-20',
    amountMinor: 3000,
    currency: 'UAH',
    direction: 'spend',
    category: null,
    labels: [],
    note: null,
    storageId: null,
    saving: null,
    unsettledCellId: null,
    counted: true,
    cameBack: false,
    ...record,
  });
  expect(result.kind).toBe('created');
}

async function sums(): Promise<CurrencySums | undefined> {
  return (await summarize(pool, userId, {})).totals[0];
}

describe('the sums of money spent from a saving', () => {
  it('keeps what is left when a spend is paid from a saving', async () => {
    await add({ category: 'ZZ-food', saving: SAVING });

    expect(await sums()).toMatchObject({ spendMinor: 3000, takenMinor: 3000 });
  });

  it('adds it to a move out of the saving, and lowers both sums by a refund', async () => {
    await add({ direction: 'transfer', category: SAVING, amountMinor: -500 });
    await add({ category: SAVING, saving: SAVING });
    await add({ category: 'ZZ-food', saving: SAVING, amountMinor: -1000 });

    expect(await sums()).toMatchObject({ spendMinor: 2000, takenMinor: 2500, savedMinor: 0 });
  });

  it('leaves out a spend that does not count, and takes nothing for a spend with no saving', async () => {
    await add({ category: 'ZZ-food', saving: SAVING, counted: false });
    await add({ category: 'ZZ-food', amountMinor: 700 });

    expect(await sums()).toMatchObject({ spendMinor: 700, takenMinor: 0 });
  });

  it('counts the same in the sums by label', async () => {
    await add({ category: 'ZZ-food', saving: SAVING, labels: ['ZZ-tea'] });

    expect(await summarizeByLabel(pool, userId, {})).toMatchObject([
      { label: 'ZZ-tea', spendMinor: 3000, takenMinor: 3000 },
    ]);
  });
});
