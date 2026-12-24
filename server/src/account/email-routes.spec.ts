import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { TEST_APP_URL, createFakeMail, linkIn, tokenIn } from '../../test/mail.ts';
import { type SignedIn, signIn } from '../../test/session.ts';
import { TEST_PASSWORD, type TestUser, createTestUser } from '../../test/users.ts';
import { buildApp } from '../app.ts';
import { migrate } from '../db/migrate.ts';
import type { AppMail } from '../mail/sender.ts';

const pool = createTestPool();
const logged: string[] = [];
const tokens: string[] = [];
let app: FastifyInstance;
let fake: ReturnType<typeof createFakeMail>;
let alice: TestUser;
let asAlice: SignedIn;
let asBob: SignedIn;

function build(mail: AppMail): Promise<FastifyInstance> {
  return buildApp({
    pool,
    staticDir: null,
    logger: { level: 'info', stream: { write: (line: string) => void logged.push(line) } },
    mail,
  });
}

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
});

beforeEach(async () => {
  await truncateUsers(pool);
  alice = await createTestUser(pool, 'alice');
  const bob = await createTestUser(pool, 'bob');
  fake = createFakeMail();
  app = await build(fake.mail);
  asAlice = await signIn(app, alice);
  asBob = await signIn(app, bob);
});

afterEach(async () => {
  tokens.push(...fake.sent.map(tokenIn));
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

async function read(as = asAlice) {
  const res = await app.inject({ method: 'GET', url: '/api/account/email', cookies: as.cookies });
  expect(res.statusCode).toBe(200);
  return res.json();
}

function save(email: string, as = asAlice, body: object = {}) {
  return app.inject({
    method: 'PUT',
    url: '/api/account/email',
    cookies: as.cookies,
    headers: { ...as.headers, host: 'other.example.test' },
    payload: { email, currentPassword: TEST_PASSWORD, language: 'en', ...body },
  });
}

function confirm(token: string, as = asAlice) {
  return app.inject({
    method: 'POST',
    url: '/api/account/email/confirm',
    cookies: as.cookies,
    headers: as.headers,
    payload: { token },
  });
}

function remove(as = asAlice) {
  return app.inject({
    method: 'DELETE',
    url: '/api/account/email',
    cookies: as.cookies,
    headers: as.headers,
  });
}

async function saveAndConfirm(email: string, as = asAlice): Promise<void> {
  expect((await save(email, as)).json().link).toBe('sent');
  expect((await confirm(tokenIn(fake.sent.at(-1)), as)).statusCode).toBe(204);
}

async function rowCount(): Promise<number> {
  const { rows } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM user_emails');
  return rows[0]!.n;
}

describe('the email of a user', () => {
  it('sends a link that starts with the set address and waits until it is opened', async () => {
    const res = await save('zz-a@example.test');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      email: null,
      waitingEmail: 'zz-a@example.test',
      mail: { ready: true, missingKeys: [] },
      link: 'sent',
    });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({
      to: 'zz-a@example.test',
      subject: 'Confirm your email for Money Flow',
    });
    const link = linkIn(fake.sent[0]);
    expect(link.origin).toBe(TEST_APP_URL);
    expect(link.pathname).toBe('/confirm-email');
    expect(link.search).toBe('');

    expect((await confirm(tokenIn(fake.sent[0]))).statusCode).toBe(204);
    expect(await read()).toMatchObject({ email: 'zz-a@example.test', waitingEmail: null });
  });

  it('writes the mail in Ukrainian when the page is Ukrainian', async () => {
    await save('zz-a@example.test', asAlice, { language: 'uk' });

    expect(fake.sent[0]?.subject).toBe('Підтвердьте свою електронну пошту для Money Flow');
    expect(fake.sent[0]?.text).toContain('24 години');
  });

  it('confirms once', async () => {
    await saveAndConfirm('zz-a@example.test');

    const again = await confirm(tokenIn(fake.sent[0]));

    expect(again.statusCode).toBe(400);
    expect(again.json().error.reason).toBe('link_invalid');
  });

  it('refuses a link after 24 hours', async () => {
    await save('zz-a@example.test');
    const { rows } = await pool.query<{ hours: number }>(
      `SELECT round(extract(epoch FROM confirm_expires_at - now()) / 3600)::int AS hours
         FROM user_emails`,
    );
    expect(rows[0]?.hours).toBe(24);
    await pool.query(`UPDATE user_emails SET confirm_expires_at = now() - interval '1 second'`);

    expect((await confirm(tokenIn(fake.sent[0]))).json().error.reason).toBe('link_invalid');
    expect(await read()).toMatchObject({ email: null, waitingEmail: 'zz-a@example.test' });
  });

  it('refuses the link of another user', async () => {
    await save('zz-a@example.test');

    expect((await confirm(tokenIn(fake.sent[0]), asBob)).json().error.reason).toBe('link_invalid');
    expect(await read(asBob)).toMatchObject({ email: null, waitingEmail: null });
    expect(await read()).toMatchObject({ email: null });
  });

  it('keeps the confirmed email until the link of the new one is opened', async () => {
    await saveAndConfirm('zz-a@example.test');

    await save('zz-b@example.test');
    expect(await read()).toMatchObject({
      email: 'zz-a@example.test',
      waitingEmail: 'zz-b@example.test',
    });

    await confirm(tokenIn(fake.sent.at(-1)));
    expect(await read()).toMatchObject({ email: 'zz-b@example.test', waitingEmail: null });
    expect(await rowCount()).toBe(1);
  });

  it.each(['zz-a@example.test', 'ZZ-A@example.test'])(
    'keeps the confirmed email confirmed when it is saved again as %s',
    async (again) => {
      await saveAndConfirm('zz-a@example.test');
      await save('zz-b@example.test');
      const mails = fake.sent.length;

      const res = await save(again);

      expect(res.json()).toMatchObject({ email: again, waitingEmail: null, link: 'not_needed' });
      expect(fake.sent).toHaveLength(mails);
    },
  );

  it('refuses the email of another user in any letter case, with no error in the database', async () => {
    await saveAndConfirm('zz-b@example.test', asBob);
    await save('zz-a@example.test');
    const query = vi.spyOn(pg.Client.prototype, 'query');

    const res = await save('ZZ-B@EXAMPLE.TEST');

    const failed = query.mock.settledResults.filter(({ type }) => type === 'rejected');
    const statements = query.mock.calls.length;
    query.mockRestore();
    expect(res.statusCode).toBe(409);
    expect(res.json().error.reason).toBe('email_taken');
    expect(statements).toBeGreaterThan(3);
    expect(failed).toEqual([]);
    expect(await read()).toMatchObject({ waitingEmail: 'zz-a@example.test' });
    expect((await confirm(tokenIn(fake.sent.at(-1)))).statusCode).toBe(204);
  });

  it('refuses an email that waits for another user, but not once its link has ended', async () => {
    await save('zz-b@example.test', asBob);
    expect((await save('zz-b@example.test')).json().error.reason).toBe('email_taken');
    await pool.query(`UPDATE user_emails SET confirm_expires_at = now() - interval '1 second'`);

    expect((await save('zz-b@example.test')).json().link).toBe('sent');
    expect(await read(asBob)).toMatchObject({ waitingEmail: null });
  });

  it('ends the link of an email that another one replaces, and of the same one saved again', async () => {
    await save('zz-a@example.test');
    await save('zz-b@example.test');
    await save('zz-b@example.test');

    const [first, second, third] = fake.sent.map(tokenIn);
    expect((await confirm(first!)).json().error.reason).toBe('link_invalid');
    expect((await confirm(second!)).json().error.reason).toBe('link_invalid');
    expect((await confirm(third!)).statusCode).toBe(204);
    expect(await read()).toMatchObject({ email: 'zz-b@example.test' });
  });

  it('leaves one waiting email when two are saved at once', async () => {
    const both = await Promise.all([save('zz-a@example.test'), save('zz-b@example.test')]);

    expect(both.map((res) => res.statusCode)).toEqual([200, 200]);
    expect(await rowCount()).toBe(1);
  });

  it.each([
    '',
    'zz-a',
    'zz-a@example',
    'zz a@example.test',
    'zz-a@example.test\nBcc: zz-b@example.test',
    'zz-ї@example.test',
    `${'a'.repeat(243)}@example.test`,
  ])('refuses %j', async (email) => {
    const res = await save(email);

    expect(res.statusCode).toBe(400);
    expect(res.json().error.reason).toBe('email_invalid');
    expect(await rowCount()).toBe(0);
  });

  it('takes an email with spaces around it, as a phone keyboard leaves them', async () => {
    expect((await save(' zz-a@example.test ')).json().waitingEmail).toBe('zz-a@example.test');
  });

  it('counts the tries of both routes that ask for the password together, for each user', async () => {
    const change = (as = asAlice) =>
      app.inject({
        method: 'PUT',
        url: '/api/auth/password',
        ...as,
        payload: { currentPassword: 'ZZ-wrong', newPassword: 'another test password' },
      });
    const statuses = [];
    for (let tries = 0; tries < 3; tries += 1) {
      const res = await save('zz-a@example.test', asAlice, { currentPassword: 'ZZ-wrong' });
      statuses.push(res.statusCode, (await change()).statusCode);
    }

    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    expect((await change(asBob)).statusCode).toBe(401);
  });

  it('changes nothing with a wrong password, and stops the sixth try in a minute', async () => {
    for (let tries = 0; tries < 5; tries += 1) {
      const res = await save('zz-a@example.test', asAlice, { currentPassword: 'ZZ-wrong' });
      expect(res.statusCode).toBe(401);
      expect(res.json().error).toMatchObject({
        code: 'invalid_credentials',
        reason: 'current_password_wrong',
      });
    }

    expect((await save('zz-a@example.test')).statusCode).toBe(429);
    expect((await save('zz-b@example.test', asBob)).statusCode).toBe(200);
    expect(await read()).toMatchObject({ email: null, waitingEmail: null });
    expect(fake.sent).toHaveLength(1);
  });

  it('removes the confirmed and the waiting email', async () => {
    await saveAndConfirm('zz-a@example.test');
    await save('zz-b@example.test');
    await save('zz-c@example.test', asBob);

    expect((await remove()).statusCode).toBe(204);

    expect(await read()).toMatchObject({ email: null, waitingEmail: null });
    expect(await read(asBob)).toMatchObject({ waitingEmail: 'zz-c@example.test' });
    expect((await confirm(tokenIn(fake.sent[1]))).json().error.reason).toBe('link_invalid');
  });

  it('keeps the email waiting when the mail fails, and a second save sends a new link', async () => {
    fake.failWith('ETIMEDOUT');
    const failed = await save('zz-a@example.test');
    expect(failed.statusCode).toBe(200);
    expect(failed.json()).toMatchObject({ waitingEmail: 'zz-a@example.test', link: 'failed' });
    expect(logged.some((line) => line.includes('MailError ETIMEDOUT'))).toBe(true);

    fake.failWith(null);
    expect((await save('zz-a@example.test')).json().link).toBe('sent');
    expect((await confirm(tokenIn(fake.sent[0]))).statusCode).toBe(204);
  });

  it('names the missing keys and saves nothing when mail is not set up', async () => {
    await app.close();
    app = await build({ ready: false, keys: ['SMTP_HOST', 'APP_URL'] });

    expect(await read()).toEqual({
      email: null,
      waitingEmail: null,
      mail: { ready: false, missingKeys: ['SMTP_HOST', 'APP_URL'] },
    });
    const res = await save('zz-a@example.test');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.reason).toBe('email_not_set_up');
    expect(await rowCount()).toBe(0);
  });

  it('holds no address, password or token in the log of all the tests above', () => {
    const log = logged.join('');

    for (const line of ['email saved', 'email confirmed', 'email removed', 'mail not sent']) {
      expect(log).toContain(line);
    }
    expect(log).toContain('wrong current password');
    expect(tokens.length).toBeGreaterThan(10);
    expect(tokens.filter((token) => log.includes(token))).toEqual([]);
    expect(log).not.toMatch(/@example/i);
    expect(log).not.toContain(TEST_PASSWORD);
    expect(log).not.toContain('ZZ-wrong');
  });
});
