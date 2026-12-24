import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestPool, resetDatabase, truncateUsers } from '../../test/db.ts';
import { TEST_APP_URL, createFakeMail, linkIn, tokenIn } from '../../test/mail.ts';
import { type SignedIn, signIn } from '../../test/session.ts';
import { TEST_PASSWORD, type TestUser, createTestUser } from '../../test/users.ts';
import { buildApp } from '../app.ts';
import { sha256 } from '../auth/sessions.ts';
import { migrate } from '../db/migrate.ts';
import type { AppMail } from '../mail/sender.ts';

const NEW_PASSWORD = 'another test password';
const EMAIL = 'zz-a@example.test';
const OUTCOME = /"msg":"(reset link (sent|refused|failed)|mail not sent)"/;

const pool = createTestPool();
const logged: string[] = [];
const tokens: string[] = [];
let app: FastifyInstance;
let fake: ReturnType<typeof createFakeMail>;
let alice: TestUser;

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
  await pool.query(
    'INSERT INTO user_emails (user_id, email, confirmed_at) VALUES ($1, $2, now())',
    [alice.id, EMAIL],
  );
  fake = createFakeMail();
  app = await build(fake.mail);
});

afterEach(async () => {
  tokens.push(...fake.sent.map(tokenIn));
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

const outcomes = (): number => logged.filter((line) => OUTCOME.test(line)).length;

/** The answer comes before the work, so this waits for the line that ends the work. */
async function forgot(email: string, language = 'en') {
  const before = outcomes();
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/password/forgot',
    headers: { host: 'other.example.test' },
    payload: { email, language },
  });
  if (res.statusCode === 202) await vi.waitFor(() => expect(outcomes()).toBe(before + 1));
  return res;
}

function reset(token: string, newPassword = NEW_PASSWORD) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/password/reset',
    payload: { token, newPassword },
  });
}

async function loginStatus(password: string): Promise<number> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: 'alice', password },
  });
  return res.statusCode;
}

async function meStatus(as: SignedIn): Promise<number> {
  const res = await app.inject({ method: 'GET', url: '/api/auth/me', cookies: as.cookies });
  return res.statusCode;
}

describe('POST /api/auth/password/forgot', () => {
  it('answers the same for a known, an unknown, a waiting and a wrong email, and mails the first alone', async () => {
    await pool.query(
      `INSERT INTO user_emails (user_id, email, confirm_hash, confirm_expires_at)
       VALUES ($1, 'zz-waiting@example.test', $2, now() + interval '1 day')`,
      [alice.id, Buffer.alloc(32, 1)],
    );
    const answers = [];
    for (const email of [EMAIL, 'zz-none@example.test', 'zz-waiting@example.test', 'zz']) {
      const { statusCode, body, headers } = await forgot(email);
      const {
        date: _date,
        'x-ratelimit-remaining': _left,
        'x-ratelimit-reset': _reset,
        ...others
      } = headers;
      answers.push({ statusCode, body, others });
    }

    expect(answers[0]).toMatchObject({ statusCode: 202, body: '' });
    expect(answers.slice(1)).toEqual([answers[0], answers[0], answers[0]]);
    expect(fake.sent.map(({ to }) => to)).toEqual([EMAIL]);
  });

  it('answers before the email is looked up', async () => {
    const before = outcomes();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('LOCK TABLE user_emails IN ACCESS EXCLUSIVE MODE');
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/password/forgot',
        payload: { email: EMAIL, language: 'en' },
      });
      expect(res.statusCode).toBe(202);
      expect(outcomes()).toBe(before);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    await vi.waitFor(() => expect(outcomes()).toBe(before + 1));
  });

  it('answers before the mail is sent', async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await app.close();
    app = await build({ ...fake.mail, sender: { send: () => held } });
    const before = outcomes();

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/password/forgot',
      payload: { email: EMAIL, language: 'en' },
    });

    expect(res.statusCode).toBe(202);
    expect(outcomes()).toBe(before);
    release();
    await app.close();
    expect(outcomes()).toBe(before + 1);
  });

  it('builds the link from the set address, not from the request, and mails the stored address', async () => {
    await forgot(EMAIL.toUpperCase());

    expect(fake.sent[0]).toMatchObject({
      to: EMAIL,
      subject: 'Set a new password for Money Flow',
    });
    const link = linkIn(fake.sent[0]);
    expect(link.origin).toBe(TEST_APP_URL);
    expect(link.pathname).toBe('/reset-password');
    expect(link.search).toBe('');
  });

  it('writes the mail in Ukrainian when the page is Ukrainian', async () => {
    await forgot(EMAIL, 'uk');

    expect(fake.sent[0]?.subject).toBe('Новий пароль для Money Flow');
    expect(fake.sent[0]?.text).toContain('30 хвилин');
  });

  it('stores the hash of the token for 30 minutes, never the token', async () => {
    await forgot(EMAIL);

    const { rows } = await pool.query<{ token_hash: Buffer; minutes: number }>(
      `SELECT token_hash, round(extract(epoch FROM expires_at - now()) / 60)::int AS minutes
         FROM password_resets`,
    );
    expect(rows).toEqual([{ token_hash: sha256(tokenIn(fake.sent[0])), minutes: 30 }]);
  });

  it('sends no fourth working link, and one more when an earlier one has ended', async () => {
    for (let count = 0; count < 4; count += 1) await forgot(EMAIL);
    expect(fake.sent).toHaveLength(3);
    await pool.query(
      `UPDATE password_resets SET expires_at = now() - interval '1 second'
        WHERE id = (SELECT min(id) FROM password_resets)`,
    );

    await forgot(EMAIL);

    expect(fake.sent).toHaveLength(4);
  });

  it('stops the sixth request in a minute', async () => {
    for (let count = 0; count < 5; count += 1) {
      expect((await forgot('zz-none@example.test')).statusCode).toBe(202);
    }

    expect((await forgot(EMAIL)).statusCode).toBe(429);
  });

  it('answers 202 when the mail fails, and the failed link does not count', async () => {
    fake.failWith('EAUTH');
    for (let count = 0; count < 3; count += 1) {
      expect((await forgot(EMAIL)).statusCode).toBe(202);
    }
    expect(logged.some((line) => line.includes('MailError EAUTH'))).toBe(true);

    fake.failWith(null);
    await forgot(EMAIL);
    expect(fake.sent).toHaveLength(1);
  });

  it('answers 202 and keeps running when the database fails after the answer', async () => {
    await pool.query('ALTER TABLE password_resets RENAME TO zz_resets');
    try {
      expect((await forgot(EMAIL)).statusCode).toBe(202);
    } finally {
      await pool.query('ALTER TABLE zz_resets RENAME TO password_resets');
    }

    expect(logged.some((line) => line.includes('"msg":"reset link failed"'))).toBe(true);
    expect((await app.inject('/api/health')).statusCode).toBe(200);
  });

  it('says the same to every address when mail is not set up', async () => {
    await app.close();
    app = await build({ ready: false, keys: ['SMTP_HOST'] });

    for (const email of [EMAIL, 'zz-none@example.test']) {
      const res = await forgot(email);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.reason).toBe('email_not_set_up');
      expect(res.body).not.toContain('SMTP_HOST');
    }
  });
});

describe('POST /api/auth/password/reset', () => {
  it('sets the password once and ends every session of the user', async () => {
    const here = await signIn(app, alice);
    const there = await signIn(app, alice);
    await forgot(EMAIL);
    await forgot(EMAIL);
    const [first, second] = fake.sent.map(tokenIn);

    expect((await reset(first!)).statusCode).toBe(204);

    expect([await meStatus(here), await meStatus(there)]).toEqual([401, 401]);
    expect(await loginStatus(NEW_PASSWORD)).toBe(200);
    expect(await loginStatus(TEST_PASSWORD)).toBe(401);
    for (const used of [first!, second!]) {
      const res = await reset(used, 'a third test password');
      expect(res.statusCode).toBe(400);
      expect(res.json().error.reason).toBe('link_invalid');
    }
  });

  it('refuses a link after 30 minutes, and one that never was', async () => {
    await forgot(EMAIL);
    await pool.query(`UPDATE password_resets SET expires_at = now() - interval '1 second'`);

    expect((await reset(tokenIn(fake.sent[0]))).json().error.reason).toBe('link_invalid');
    expect((await reset('ZZ-token')).json().error.reason).toBe('link_invalid');
    expect(await loginStatus(TEST_PASSWORD)).toBe(200);
  });

  it('lets one of two uses at once win', async () => {
    await forgot(EMAIL);
    const token = tokenIn(fake.sent[0]);

    const both = await Promise.all([reset(token), reset(token, 'a third test password')]);

    expect(both.map((res) => res.statusCode).sort()).toEqual([204, 400]);
  });

  it('refuses 11 and 257 characters, keeps the link, and takes 12', async () => {
    await forgot(EMAIL);
    const token = tokenIn(fake.sent[0]);

    const short = await reset(token, 'x'.repeat(11));
    expect(short.statusCode).toBe(400);
    expect(short.json().error).toMatchObject({ reason: 'password_too_short', params: { min: 12 } });
    expect((await reset(token, 'x'.repeat(257))).json().error.reason).toBe('request_invalid');
    expect((await reset(token, 'x'.repeat(12))).statusCode).toBe(204);
  });

  it('refuses a link after its email is removed', async () => {
    await forgot(EMAIL);
    await pool.query('DELETE FROM user_emails');

    expect((await reset(tokenIn(fake.sent[0]))).json().error.reason).toBe('link_invalid');
  });

  it('refuses a link of the old email after a new one is confirmed', async () => {
    await forgot(EMAIL);
    const as = await signIn(app, alice);
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/account/email',
      ...as,
      payload: {
        email: 'zz-new@example.test',
        currentPassword: TEST_PASSWORD,
        language: 'en',
      },
    });
    expect(saved.json().link).toBe('sent');
    const confirmed = await app.inject({
      method: 'POST',
      url: '/api/account/email/confirm',
      ...as,
      payload: { token: tokenIn(fake.sent[1]) },
    });
    expect(confirmed.statusCode).toBe(204);

    expect((await reset(tokenIn(fake.sent[0]))).json().error.reason).toBe('link_invalid');
    expect(await loginStatus(TEST_PASSWORD)).toBe(200);
  });

  it('stops the sixth try in a minute', async () => {
    for (let tries = 0; tries < 5; tries += 1) {
      expect((await reset('ZZ-token')).statusCode).toBe(400);
    }

    expect((await reset('ZZ-token')).statusCode).toBe(429);
  });

  it('holds no address, password or token in the log of all the tests above', () => {
    const log = logged.join('');

    for (const text of ['reset link sent', 'reset link refused', 'password reset']) {
      expect(log).toContain(text);
    }
    for (const reason of ['unknown_email', 'too_many_links']) expect(log).toContain(reason);
    expect(tokens.length).toBeGreaterThan(10);
    expect(tokens.filter((token) => log.includes(token))).toEqual([]);
    expect(log).not.toMatch(/@example/i);
    for (const password of [TEST_PASSWORD, NEW_PASSWORD, 'xxxxxxxxxxx']) {
      expect(log).not.toContain(password);
    }
  });
});
