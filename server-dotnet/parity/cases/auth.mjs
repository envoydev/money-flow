import { PASSWORD, addUser } from '../data.mjs';

const LOGIN = '/api/auth/login';
const WRONG = 'wrong password 1';

export async function auth(t) {
  await refusedLogins(t);
  await limitedLogins(t);
  await sessions(t);
  await xsrf(t);
  await newPassword(t);
}

async function refusedLogins(t) {
  await t.send('POST', LOGIN, { body: { username: 'zz-nobody', password: WRONG }, status: 401 });
  await t.send('POST', LOGIN, { body: { username: 'zz-bob', password: WRONG }, status: 401 });
  const bodies = [
    ...['null', '[]', '{}', '"text"', '1', '{"username":"zz-bob"}', '{"password":"x"}'],
    ...['{"username":"","password":"x"}', '{"username":"zz-bob","password":""}'],
    ...['{"username":1,"password":"x"}', '{"username":null,"password":"x"}'],
    ...[
      '{"username":"zz-bob","password":"x","admin":true}',
      '{"username":"zz\\u0000","password":"x"}',
    ],
    `{"username":"${'a'.repeat(65)}","password":"x"}`,
    `{"username":"zz-bob","password":"${'a'.repeat(257)}"}`,
    `{"username":"zz-bob","password":"${'😀'.repeat(257)}"}`,
  ];
  for (const body of bodies) {
    await t.send('POST', LOGIN, { body, status: 400, name: `login with ${body.slice(0, 50)}` });
  }
  await t.send('POST', LOGIN, {
    body: `{"username":"zz-long","password":"${'😀'.repeat(256)}"}`,
    status: 401,
  });
  await t.send('POST', LOGIN, {
    body: '{"username":"zz-half\\ud83d","password":"x"}',
    status: 401,
  });
  await t.send('POST', LOGIN, {
    status: 415,
    body: 'x',
    headers: { 'content-type': 'text/plain' },
  });
  await t.send('POST', LOGIN, { status: 400 });
  await t.send('POST', LOGIN, { status: 400, body: '{' });
}

async function limitedLogins(t) {
  for (const username of [
    ' ZZ-Limit',
    'zz-limit ',
    'ZZ-LIMIT',
    'zz-limit',
    '\u00a0zz-limit\ufeff',
  ]) {
    await t.send('POST', LOGIN, { body: { username, password: WRONG }, status: 401 });
  }
  await t.send('POST', LOGIN, { body: { username: 'zz-limit', password: WRONG }, status: 429 });
  await t.send('POST', LOGIN, { body: { username: 'zz-limit', password: WRONG }, status: 429 });
}

async function sessions(t) {
  await t.sql(...addUser('zz-session'));
  const as = await t.signIn(' ZZ-Session ', PASSWORD);
  await t.send('GET', '/api/auth/me', { as, status: 200 });
  await t.send('HEAD', '/api/auth/me', { as, status: 200 });
  const noXsrf = as.map(({ cookie }) => ({ cookie: cookie.split(';')[0] }));
  await t.send('GET', '/api/auth/me', { as: noXsrf, status: 200, name: 'me with no XSRF cookie' });
  await t.sql("UPDATE sessions SET expires_at = now() + interval '28 days'");
  await t.send('GET', '/api/auth/me', { as, status: 200, name: 'me with a session to renew' });
  await t.sql("UPDATE sessions SET expires_at = now() - interval '1 second'");
  await t.send('GET', '/api/auth/me', { as, status: 401, name: 'me with an ended session' });
  for (const cookie of ['', 'mf_session=', 'mf_session=abc', 'x=1; mf_session=abc; mf_session=d']) {
    await t.send('GET', '/api/auth/me', {
      headers: { cookie },
      status: 401,
      name: `me: ${cookie}`,
    });
  }
  const again = await t.signIn('zz-session', PASSWORD);
  await t.sql("UPDATE sessions SET expires_at = now() + interval '28 days'");
  await t.send('POST', '/api/auth/logout', {
    as: again,
    status: 204,
    name: 'logout of a session to renew',
  });
  await t.send('POST', '/api/auth/logout', { as: again, status: 401, name: 'logout twice' });
}

async function xsrf(t) {
  const as = await t.signIn('zz-session', PASSWORD);
  const cookies = as.map(({ cookie }) => ({ cookie }));
  await t.send('POST', '/api/auth/logout', { as: cookies, status: 403 });
  await t.send('POST', '/api/auth/logout', {
    as: cookies,
    headers: { 'x-xsrf-token': 'x' },
    status: 403,
  });
  await t.send('POST', '/api/auth/logout', {
    as: cookies,
    headers: { 'x-xsrf-token': '' },
    status: 403,
  });
  await t.send('POST', '/api/auth/logout', { as, body: '{', status: 400 });
  await t.send('POST', '/api/auth/logout', { as, body: '{"a":1}', status: 204 });
}

async function newPassword(t) {
  const path = '/api/auth/password';
  await t.sql(...addUser('zz-password'));
  const as = await t.signIn('zz-password', PASSWORD);
  await t.signIn('zz-password', PASSWORD);
  const change = (currentPassword, chosen, status) =>
    t.send('PUT', path, { as, body: { currentPassword, newPassword: chosen }, status });
  await t.send('PUT', path, { body: {}, status: 401 });
  await t.send('PUT', path, { as, body: {}, status: 400 });
  await t.send('PUT', path, { as, body: { currentPassword: 1, newPassword: 'x' }, status: 400 });
  await change(PASSWORD, 'x'.repeat(11), 400);
  await change(PASSWORD, 'x'.repeat(257), 400);
  await change(WRONG, 'x'.repeat(12), 401);
  await change(PASSWORD, 'invented password 2', 204);
  await change(PASSWORD, 'invented password 3', 401);
  await change('invented password 2', 'invented password 3', 429);
  await t.signIn('zz-password', 'invented password 2');
  await t.send('POST', LOGIN, {
    body: { username: 'zz-password', password: PASSWORD },
    status: 401,
  });
}
