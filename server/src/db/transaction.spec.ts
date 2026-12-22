import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { inTransaction } from './transaction.ts';

const pool = createTestPool();

beforeAll(async () => {
  await resetDatabase(pool);
  await pool.query('CREATE TABLE notes (body TEXT NOT NULL)');
});

afterAll(async () => {
  await pool.end();
});

async function count(): Promise<number> {
  const { rows } = await pool.query<{ n: number }>('SELECT count(*)::INT AS n FROM notes');
  return rows[0]!.n;
}

describe('inTransaction', () => {
  it('keeps nothing of a unit that failed and throws its error', async () => {
    const failed = inTransaction(pool, async (client) => {
      await client.query("INSERT INTO notes VALUES ('one')");
      throw new Error('the first failure');
    });

    await expect(failed).rejects.toThrow('the first failure');
    expect(await count()).toBe(0);
  });

  it('throws the error that broke the connection, not the one of the rollback', async () => {
    const failed = inTransaction(pool, async (client) => {
      await client.query('SELECT pg_terminate_backend(pg_backend_pid())');
    });

    await expect(failed).rejects.toMatchObject({ code: '57P01' });
    expect(await count()).toBe(0);
  });
});
