import { createHash } from 'node:crypto';
import { PASSWORD, addUser } from '../data.mjs';

const EMAIL = '/api/account/email';
const CONFIRM = '/api/account/email/confirm';
const FORGOT = '/api/auth/password/forgot';
const RESET = '/api/auth/password/reset';
const token = (letter) => letter.repeat(43);
const hashOf = (text) => createHash('sha256').update(text).digest();

/** Every route of the email and of the forgotten password with mail off; `mails` has it on. */
export async function account(t) {
  await t.sql(...addUser('zz-email'));
  await t.sql(...addUser('zz-email-2'));
  const as = await t.signIn('zz-email', PASSWORD);
  await savesNothing(t, as);
  await confirms(t, as);
  await t.send('DELETE', EMAIL, { status: 401 });
  await t.send('DELETE', EMAIL, { as, status: 204 });
  await t.send('GET', EMAIL, { as, status: 200 });
  await t.send('DELETE', EMAIL, { as, status: 204, name: 'remove no email' });
  await forgot(t);
  await reset(t);
}

async function savesNothing(t, as) {
  await t.send('GET', EMAIL, { status: 401 });
  await t.send('GET', EMAIL, { as, status: 200 });
  await t.send('HEAD', EMAIL, { as, status: 200 });
  await t.send('PUT', EMAIL, { body: {}, status: 401 });
  const good = { email: 'zz-a@example.test', currentPassword: PASSWORD, language: 'en' };
  const wrong = [
    ...[{}, { ...good, email: 1 }, { ...good, email: null }, { ...good, language: 'de' }],
    ...[
      { ...good, language: null },
      { ...good, currentPassword: '' },
      { ...good, extra: 1 },
    ],
    { ...good, email: 'x'.repeat(1001) },
    { ...good, currentPassword: 'x'.repeat(257) },
  ];
  for (const body of wrong) await t.send('PUT', EMAIL, { as, body, status: 400 });
  await t.send('PUT', EMAIL, { as, body: good, status: 409 });
  await t.send('PUT', EMAIL, { as, body: { ...good, email: 'x' }, status: 409 });
}

async function confirms(t, as) {
  await t.sql(
    `INSERT INTO user_emails (user_id, email, confirm_hash, confirm_expires_at)
     SELECT id, 'ZZ-wait@example.test', $1::bytea, now() + interval '1 hour' FROM users WHERE name = 'zz-email'
     UNION ALL
     SELECT id, 'zz-other@example.test', $2::bytea, now() + interval '1 hour' FROM users WHERE name = 'zz-email-2'`,
    [hashOf(token('a')), hashOf(token('b'))],
  );
  await t.send('GET', EMAIL, { as, status: 200, name: 'a waiting email' });
  await t.send('POST', CONFIRM, { body: { token: 'x' }, status: 401 });
  for (const body of [{}, { token: 1 }, { token: 'x'.repeat(1001) }, { token: 'x', a: 1 }]) {
    await t.send('POST', CONFIRM, { as, body, status: 400 });
  }
  for (const text of ['', token('x'), token('b')]) {
    await t.send('POST', CONFIRM, { as, body: { token: text }, status: 400 });
  }
  await t.send('POST', CONFIRM, { as, body: { token: token('a') }, status: 204 });
  await t.send('POST', CONFIRM, { as, body: { token: token('a') }, status: 400 });
  await t.send('GET', EMAIL, { as, status: 200, name: 'a confirmed email' });
}

async function forgot(t) {
  const good = { email: 'zz-a@example.test', language: 'uk' };
  const wrong = [{}, { ...good, language: 'x' }, { ...good, email: 'x'.repeat(1001) }, 'null'];
  for (const body of wrong) await t.send('POST', FORGOT, { body, status: 400 });
  for (let i = 0; i < 5; i += 1) await t.send('POST', FORGOT, { body: good, status: 409 });
  await t.send('POST', FORGOT, { body: good, status: 429 });
}

async function reset(t) {
  await t.sql(
    `WITH mine AS (
       INSERT INTO user_emails (user_id, email, confirmed_at)
       SELECT id, 'zz-reset@example.test', now() FROM users WHERE name = 'zz-email' RETURNING id
     )
     INSERT INTO password_resets (email_id, token_hash, expires_at)
     SELECT id, $1::bytea, now() + interval '10 minutes' FROM mine
     UNION ALL SELECT id, $2::bytea, now() - interval '1 second' FROM mine`,
    [hashOf(token('c')), hashOf(token('d'))],
  );
  const send = (text, newPassword, status) =>
    t.send('POST', RESET, { body: { token: text, newPassword }, status });
  await t.send('POST', RESET, { body: {}, status: 400 });
  await t.send('POST', RESET, { body: { token: 'x', newPassword: null }, status: 400 });
  await send('x'.repeat(1001), 'x', 400);
  await send(token('c'), 'too short', 400);
  await send(token('c'), 'x'.repeat(257), 400);
  await send(token('d'), 'invented password 4', 400);
  await send(token('c'), 'invented password 4', 204);
  await send(token('c'), 'invented password 5', 400);
  await send(token('c'), 'invented password 5', 429);
  await t.signIn('zz-email', 'invented password 4');
}
