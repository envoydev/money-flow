const HOST = 'Host: localhost\r\n';

export async function errors(t) {
  await unknownPaths(t);
  await rawTargets(t);
  await bodiesOfUnknownPaths(t);
}

async function unknownPaths(t) {
  const paths = [
    ...['/', '/api', '/api/', '/api/nope', '/api/health/', '/API/health', '/api//health'],
    ...['/api/health;x', '/api/%2Fhealth', '/api/health%20', '/index.html'],
    ...['/api/%D1%97', '/api/a+b'],
  ];
  for (const path of paths) await t.send('GET', path, { status: 404 });
  await t.send('GET', '/api/nope?q=a%00b', { status: 400 });
  for (const path of ['/api/%ZZ', '/api/%', '/api/%C3', '/%ff', '/api/nope/%E0%A4%A']) {
    await t.send('GET', path, { status: 400 });
  }
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    await t.send(method, '/api/health', { status: 404 });
  }
}

async function rawTargets(t) {
  const get = (target, version = '1.1') => `GET ${target} HTTP/${version}\r\n${HOST}\r\n`;
  const targets = [
    ...['/api/../api/health', '/api/./health', 'http://localhost/api/health'],
    ...['http://localhost/api/nope?x=1', '/api/health?', '/api/health??a'],
  ];
  for (const target of targets) await t.raw(`GET ${target}`, get(target));
  await t.raw('GET with HTTP/1.0', get('/api/health', '1.0'));
  await t.raw(
    'GET with HTTP/1.0 that keeps the connection',
    `GET /api/health HTTP/1.0\r\n${HOST}Connection: keep-alive\r\n\r\n`,
  );
  await t.raw(
    'two requests on one connection',
    `GET /api/health HTTP/1.1\r\n${HOST}\r\nGET /api/nope HTTP/1.1\r\n${HOST}Connection: close\r\n\r\n`,
  );
}

async function bodiesOfUnknownPaths(t) {
  const post = (body, headers) =>
    t.send('POST', '/api/nope', { body, headers, name: `POST /api/nope ${body.slice(0, 20)}` });
  await post('{"a":1}', {});
  await post('{', {});
  await post('', {});
  await post('{"__proto__":{}}', {});
  await post('{"constructor":{"prototype":{}}}', {});
  await post('{"a":"\\u0000"}', {});
  await post('x=1', { 'content-type': 'text/plain' });
  await post('x=1', { 'content-type': 'nonsense' });
  await post('x=1', { 'content-type': 'application/json;;;' });
  await post(`"${'a'.repeat(16 * 1024)}"`, {});
  await post(`"${'a'.repeat(16 * 1024 - 2)}"`, {});
  await t.raw(
    'a chunked body over the limit',
    `POST /api/nope HTTP/1.1\r\n${HOST}Content-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n4300\r\n${'a'.repeat(0x4300)}\r\n0\r\n\r\n`,
  );
}
