import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { createTestUser, type TestUser } from '../../test/users.ts';
import { verifyPassword } from '../auth/password.ts';
import { changePassword, createSession, findActiveSession } from '../auth/sessions.ts';
import { migrate } from '../db/migrate.ts';
import { runUserPassword } from './user-password.ts';

const NEW_PASSWORD = 'ZZ-a brand new pass';

const pool = createTestPool();
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  alice = await createTestUser(pool, 'alice');
  bob = await createTestUser(pool, 'bob');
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

async function hashOf(userId: number): Promise<string> {
  const { rows } = await pool.query<{ password_hash: string }>(
    'SELECT password_hash FROM users WHERE id = $1',
    [userId],
  );
  return rows[0]!.password_hash;
}

async function signIn(userId: number) {
  const issued = await createSession(pool, { id: userId, passwordHash: await hashOf(userId) });
  return issued!;
}

describe('user:password', () => {
  it('sets the new password and signs out every device of that user only', async () => {
    const phone = await signIn(alice.id);
    const laptop = await signIn(alice.id);
    const other = await signIn(bob.id);
    const run = io([NEW_PASSWORD, NEW_PASSWORD]);

    expect(await runUserPassword(['Alice'], run.deps)).toBe(0);

    expect(run.out).toEqual(['password of alice changed, 2 sessions ended']);
    expect(await verifyPassword(await hashOf(alice.id), NEW_PASSWORD)).toBe(true);
    expect(await findActiveSession(pool, phone.token)).toBeNull();
    expect(await findActiveSession(pool, laptop.token)).toBeNull();
    expect(await findActiveSession(pool, other.token)).not.toBeNull();
  });

  it('removes the email of that user only, which a stranger with the old password could have set', async () => {
    for (const [userId, email] of [
      [alice.id, 'zz-a@example.test'],
      [bob.id, 'zz-b@example.test'],
    ]) {
      await pool.query(
        'INSERT INTO user_emails (user_id, email, confirmed_at) VALUES ($1, $2, now())',
        [userId, email],
      );
    }
    const run = io([NEW_PASSWORD, NEW_PASSWORD]);

    expect(await runUserPassword(['alice'], run.deps)).toBe(0);

    expect(run.out).toEqual([
      'password of alice changed, 0 sessions ended',
      'the email of alice is removed, save it again in Settings',
    ]);
    const { rows } = await pool.query('SELECT user_id FROM user_emails');
    expect(rows).toEqual([{ user_id: bob.id }]);
  });

  it('gives no session to a sign-in that checked the old password', async () => {
    const checked = { id: alice.id, passwordHash: await hashOf(alice.id) };
    await changePassword(pool, alice.id, 'ZZ-new hash');
    expect(await createSession(pool, checked)).toBeNull();
  });

  it('gives no session to a sign-in that arrives while the password changes', async () => {
    const checked = { id: alice.id, passwordHash: await hashOf(alice.id) };
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("UPDATE users SET password_hash = 'ZZ-new hash' WHERE id = $1", [
        alice.id,
      ]);
      await client.query('DELETE FROM sessions WHERE user_id = $1', [alice.id]);
      const late = createSession(pool, checked);
      await expect
        .poll(async () => {
          const { rows } = await pool.query(
            "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
          );
          return rows.length;
        })
        .toBe(1);
      await client.query('COMMIT');
      expect(await late).toBeNull();
    } finally {
      client.release();
    }
  });

  it('refuses an unknown user and changes nothing', async () => {
    const before = await hashOf(alice.id);
    const run = io([NEW_PASSWORD, NEW_PASSWORD]);

    expect(await runUserPassword(['nobody'], run.deps)).toBe(1);

    expect(run.err).toEqual(['no user nobody']);
    expect(await hashOf(alice.id)).toBe(before);
  });

  it.each([
    ['a short password', ['short pass', 'short pass'], 'password must be at least 12 characters'],
    ['two passwords that differ', [NEW_PASSWORD, 'ZZ-another pass'], 'passwords do not match'],
  ])('refuses %s and keeps the old one and its sessions', async (_case, answers, message) => {
    const session = await signIn(alice.id);
    const before = await hashOf(alice.id);
    const run = io([...answers]);

    expect(await runUserPassword(['alice'], run.deps)).toBe(1);

    expect(run.err).toEqual([message]);
    expect(await hashOf(alice.id)).toBe(before);
    expect(await findActiveSession(pool, session.token)).not.toBeNull();
  });

  it('refuses a call with no username before it asks for a password', async () => {
    const run = io([]);
    expect(await runUserPassword([], run.deps)).toBe(1);
    expect(run.err[0]).toMatch(/^usage:/);
  });

  it('never prints the password', async () => {
    const run = io([NEW_PASSWORD, NEW_PASSWORD]);
    await runUserPassword(['alice'], run.deps);
    expect([...run.out, ...run.err].join('\n')).not.toContain(NEW_PASSWORD);
  });
});
