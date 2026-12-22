import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { verifyPassword } from '../auth/password.ts';
import { migrate } from '../db/migrate.ts';
import { runUserAdd } from './user-add.ts';

const pool = createTestPool();

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 2 });
});

afterAll(async () => {
  await pool.end();
});

function io(answers: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    deps: {
      pool,
      prompt: async () => answers.shift() ?? '',
      out: (line: string) => out.push(line),
      err: (line: string) => err.push(line),
    },
  };
}

describe('user:add', () => {
  it('creates a lowercased user whose stored hash verifies', async () => {
    const run = io(['a long enough pass', 'a long enough pass']);
    expect(await runUserAdd(['Alice'], run.deps)).toBe(0);
    expect(run.out).toEqual(['user alice created (1 users)']);
    const { rows } = await pool.query<{ name: string; password_hash: string }>(
      "SELECT name, password_hash FROM users WHERE username = 'alice'",
    );
    expect(rows[0]?.name).toBe('alice');
    expect(await verifyPassword(rows[0]?.password_hash ?? '', 'a long enough pass')).toBe(true);
  });

  it('exits non-zero with username taken for a duplicate', async () => {
    await runUserAdd(['alice'], io(['a long enough pass', 'a long enough pass']).deps);
    const run = io(['another long pass', 'another long pass']);
    expect(await runUserAdd(['alice'], run.deps)).toBe(1);
    expect(run.err).toEqual(['username taken']);
  });

  it('refuses a username outside the allowed pattern before asking for a password', async () => {
    const run = io([]);
    expect(await runUserAdd(['Bad Name!'], run.deps)).toBe(1);
    expect(run.err[0]).toMatch(/username/);
  });

  it('refuses a password under 12 characters', async () => {
    const run = io(['short pass', 'short pass']);
    expect(await runUserAdd(['bob'], run.deps)).toBe(1);
    expect(run.err).toEqual(['password must be at least 12 characters']);
  });

  it('refuses a password that the login would not take', async () => {
    const long = 'x'.repeat(257);
    const run = io([long, long]);
    expect(await runUserAdd(['bob'], run.deps)).toBe(1);
    expect(run.err).toEqual(['password must be at most 256 characters']);
  });

  it('refuses two passwords that do not match', async () => {
    const run = io(['a long enough pass', 'a long enough pazz']);
    expect(await runUserAdd(['bob'], run.deps)).toBe(1);
    expect(run.err).toEqual(['passwords do not match']);
  });

  it('never prints the password', async () => {
    const run = io(['a long enough pass', 'a long enough pass']);
    await runUserAdd(['carol'], run.deps);
    expect([...run.out, ...run.err].join('\n')).not.toContain('a long enough pass');
  });
});
