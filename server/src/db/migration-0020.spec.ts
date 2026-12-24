import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../../test/db.ts';
import { down, migrate } from './migrate.ts';

const pool = createTestPool();
const HASH = Buffer.alloc(32, 1);
const OTHER_HASH = Buffer.alloc(32, 2);
let userId: number;

async function addUser(name: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO users (name, username, password_hash) VALUES ($1, $2, 'ZZ-hash') RETURNING id`,
    [name, name.toLowerCase()],
  );
  return rows[0]!.id;
}

async function addConfirmed(email: string, owner = userId): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    'INSERT INTO user_emails (user_id, email, confirmed_at) VALUES ($1, $2, now()) RETURNING id',
    [owner, email],
  );
  return rows[0]!.id;
}

function addWaiting(email: string, hash: Buffer | null, owner = userId) {
  return pool.query(
    `INSERT INTO user_emails (user_id, email, confirm_hash, confirm_expires_at)
     VALUES ($1, $2, $3, now() + interval '1 day')`,
    [owner, email, hash],
  );
}

function addReset(emailId: number, hash: Buffer) {
  return pool.query(
    `INSERT INTO password_resets (email_id, token_hash, expires_at)
     VALUES ($1, $2, now() + interval '30 minutes')`,
    [emailId, hash],
  );
}

beforeEach(async () => {
  await resetDatabase(pool);
  await migrate(pool, { upTo: 19 });
  userId = await addUser('ZZ-user');
  await migrate(pool, { upTo: 20 });
});

afterAll(async () => {
  await pool.end();
});

describe('migration 0020 user emails', () => {
  it('goes down and up again, and leaves the user as it was', async () => {
    const users = async () => (await pool.query('SELECT * FROM users')).rows;
    const before = await users();
    await addReset(await addConfirmed('a@zz.test'), HASH);

    await down(pool, 19);

    expect(await users()).toEqual(before);
    await migrate(pool, { upTo: 20 });
    expect((await pool.query('SELECT * FROM user_emails')).rows).toEqual([]);
    expect((await pool.query('SELECT * FROM password_resets')).rows).toEqual([]);
  });

  it('refuses the email of another user in other letters, confirmed or waiting', async () => {
    const other = await addUser('ZZ-other');
    await addConfirmed('a@zz.test');

    await expect(addConfirmed('A@zz.test', other)).rejects.toMatchObject({ code: '23505' });
    await expect(addWaiting('A@ZZ.test', HASH, other)).rejects.toMatchObject({ code: '23505' });
  });

  it('keeps one confirmed and one waiting email for each user', async () => {
    await addConfirmed('a@zz.test');
    await addWaiting('b@zz.test', HASH);

    await expect(addConfirmed('c@zz.test')).rejects.toMatchObject({ code: '23505' });
    await expect(addWaiting('d@zz.test', OTHER_HASH)).rejects.toMatchObject({ code: '23505' });
  });

  it.each([
    ['a waiting email with no link', 'a@zz.test', null],
    ['a hash of 31 bytes', 'a@zz.test', Buffer.alloc(31, 1)],
    ['an empty email', '', HASH],
    ['an email of 255 characters', `${'a'.repeat(247)}@zz.test`, HASH],
  ])('refuses %s', async (_what, email, hash) => {
    await expect(addWaiting(email, hash)).rejects.toMatchObject({ code: '23514' });
  });

  it('refuses a confirmed email that still has a link', async () => {
    await addWaiting('a@zz.test', HASH);

    await expect(pool.query('UPDATE user_emails SET confirmed_at = now()')).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('deletes the reset links of a deleted email', async () => {
    const emailId = await addConfirmed('a@zz.test');
    await addReset(emailId, HASH);

    await pool.query('DELETE FROM user_emails WHERE id = $1', [emailId]);

    expect((await pool.query('SELECT 1 FROM password_resets')).rows).toEqual([]);
  });

  it('keeps each reset token hash once and at 32 bytes', async () => {
    const emailId = await addConfirmed('a@zz.test');
    await addReset(emailId, HASH);

    await expect(addReset(emailId, HASH)).rejects.toMatchObject({ code: '23505' });
    await expect(addReset(emailId, Buffer.alloc(33, 1))).rejects.toMatchObject({ code: '23514' });
  });
});
