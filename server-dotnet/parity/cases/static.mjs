import { FILES, FILE_TIME } from '../static-folder.mjs';

const HTML = { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' };
const SCRIPT = '/main-ABC123.js';

export async function staticFiles(t) {
  await pages(t);
  await files(t);
  await partsOfAFile(t);
  await neverSent(t);
}

async function pages(t) {
  const paths = [
    '/',
    '/transactions',
    '/transactions/7?back=1',
    '/apiary',
    '/index.html',
    '/a%20b',
  ];
  for (const path of [...paths, '/missing.js', '/media', '/media/', `${SCRIPT}/`, '/.hidden']) {
    await t.send('GET', path, { headers: HTML, status: 200, name: `page ${path}` });
  }
  for (const path of ['/api', '/api/', '/api/nope', '/api/index.html', '/api?x=1']) {
    await t.send('GET', path, { headers: HTML, status: 404, name: `api path ${path}` });
  }
  for (const accept of ['*/*', 'application/json', 'TEXT/HTML']) {
    await t.send('GET', '/transactions', { headers: { accept }, status: 404 });
  }
  await t.send('GET', '/x?a=%00', { headers: HTML, name: 'page with a NUL in its query' });
  await t.send('GET', '/%zz', { headers: HTML, status: 400, name: 'page with a broken escape' });
}

async function files(t) {
  for (const name of Object.keys(FILES)) {
    const path = `/${encodeURI(name)}`;
    await t.send('GET', path, { status: 200 });
    await t.send('HEAD', path, { status: 200 });
    await t.send('GET', `${path}?v=1`, { headers: HTML, status: 200 });
  }
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    await t.send(method, SCRIPT, { status: 404 });
  }
}

async function partsOfAFile(t) {
  const since = (time) => ({ 'if-modified-since': time.toUTCString() });
  const day = 24 * 60 * 60_000;
  await t.send('GET', SCRIPT, { headers: since(FILE_TIME), status: 304, name: 'not changed' });
  await t.send('GET', '/', {
    headers: { ...HTML, ...since(FILE_TIME) },
    status: 304,
    name: 'page not changed',
  });
  await t.send('GET', SCRIPT, {
    headers: since(new Date(FILE_TIME.getTime() - day)),
    status: 200,
    name: 'changed since',
  });
  for (const range of ['bytes=0-3', 'bytes=4-', 'bytes=-2']) {
    await t.send('GET', SCRIPT, { headers: { range }, status: 206, name: `range ${range}` });
  }
}

async function neverSent(t) {
  const paths = [
    ...['/missing.js', '/media', '/media/', `${SCRIPT}/`, '/.hidden', '/%2ehidden'],
    ...[
      '/.well-known/x.txt',
      '/../outside.txt',
      '/%2e%2e/outside.txt',
      '/%2e%2e/%2e%2e/etc/passwd',
    ],
    ...['/media/..%2f..%2foutside.txt', '/media/..%5c..%5coutside.txt', '/..%2foutside.txt'],
    ...['/media%2ficons-ABC123.woff2', '/./main-ABC123.js/..', '//main-ABC123.js/x'],
  ];
  for (const path of paths) await t.send('GET', path, { status: 404, name: `never ${path}` });
  await t.send('HEAD', '/transactions', { headers: HTML, status: 404 });
}
