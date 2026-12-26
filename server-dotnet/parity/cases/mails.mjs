import { PASSWORD, addUser } from '../data.mjs';

const EMAIL = '/api/account/email';
const FORGOT = '/api/auth/password/forgot';

/** The mails that both servers send, and what becomes of one that the mail server refuses. */
export async function mails(t) {
  await saveAndReset(t, 'en');
  await saveAndReset(t, 'uk');
  await takenEmail(t);
  await refusals(t);
}

async function saveAndReset(t, language) {
  const name = `zz-mail-${language}`;
  const email = `zz-${language}@example.test`;
  await t.sql(...addUser(name));
  const as = await t.signIn(name, PASSWORD);
  const body = { email: ` ${email} `, currentPassword: PASSWORD, language };
  await t.send('PUT', EMAIL, { as, body: { ...body, email: 'none' }, status: 400 });
  await t.send('PUT', EMAIL, { as, body: { ...body, currentPassword: 'wrong' }, status: 401 });
  await t.send('PUT', EMAIL, { as, body, status: 200 });
  const tokens = compareMails(t, `the ${language} mail that confirms`);
  const bodies = tokens.map((token) => ({ token }));
  await t.send('POST', `${EMAIL}/confirm`, { as, bodies, status: 204 });
  await t.send('PUT', EMAIL, { as, body, status: 200, name: 'the same email again' });
  await t.send('GET', EMAIL, { as, status: 200 });

  await t.send('POST', FORGOT, { body: { email: email.toUpperCase(), language }, status: 202 });
  await t.waitForLog('reset link sent');
  const resets = compareMails(t, `the ${language} mail that sets a password`);
  await t.send('POST', '/api/auth/password/reset', {
    bodies: resets.map((token) => ({ token, newPassword: 'invented password 6' })),
    status: 204,
  });
  await t.signIn(name, 'invented password 6');
  await t.send('POST', FORGOT, {
    body: { email: 'zz-nobody@example.test', language },
    status: 202,
  });
  await t.waitForLog('reset link refused');
}

async function takenEmail(t) {
  await t.sql(...addUser('zz-mail-other'));
  const as = await t.signIn('zz-mail-other', PASSWORD);
  const body = { email: 'ZZ-EN@example.test', currentPassword: PASSWORD, language: 'en' };
  await t.send('PUT', EMAIL, { as, body, status: 409, name: 'the email of another user' });
}

async function refusals(t) {
  for (const fault of ['starttls', 'auth', 'rcpt', 'data', 'drop']) {
    const name = `zz-fault-${fault}`;
    await t.sql(...addUser(name));
    const as = await t.signIn(name, PASSWORD);
    for (const { smtp } of t.servers) smtp.fault = fault;
    const body = { email: `${name}@example.test`, currentPassword: PASSWORD, language: 'en' };
    await t.send('PUT', EMAIL, { as, body, status: 200, name: `a mail refused at ${fault}` });
  }
}

/** Compares the one new mail of each server and gives the tokens of their links. */
function compareMails(t, name) {
  const sent = t.servers.map(({ smtp }) => smtp.mails.splice(0));
  const tokens = sent.map(([mail]) => /#([\w-]{43})(?=\n)/.exec(mail?.text ?? '')?.[1] ?? 'none');
  const [node, dotnet] = sent.map((list, i) =>
    JSON.stringify(list).replaceAll(tokens[i], '<token>'),
  );
  t.note(name, 'mail', node, dotnet);
  t.note(name, 'one mail with a token', `1 ${tokens[0].length}`, '1 43');
  t.seen.mails = (t.seen.mails ?? 0) + sent[0].length;
  return tokens;
}
