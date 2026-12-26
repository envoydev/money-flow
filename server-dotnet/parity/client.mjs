import { Agent, request } from 'node:https';
import tls from 'node:tls';

const HOST = '127.0.0.1';
const RAW_QUIET_MS = 300;

export function createClient(port) {
  const agent = new Agent({ keepAlive: true, rejectUnauthorized: false });
  return {
    port,
    close: () => agent.destroy(),
    /** Sends one request as it is; `path` is never cleaned up. */
    send: ({ method, path, headers = {}, body }) =>
      new Promise((resolve, reject) => {
        const sent = request(
          { host: HOST, port, agent, method, path, headers: { host: 'localhost', ...headers } },
          (response) => {
            const chunks = [];
            response.on('data', (chunk) => chunks.push(chunk));
            response.on('error', reject);
            response.on('end', () => {
              resolve({
                status: response.statusCode,
                headers: pairs(response.rawHeaders),
                text: Buffer.concat(chunks).toString('utf8'),
              });
            });
          },
        );
        sent.on('error', reject);
        sent.end(body);
      }),
    /** Writes text on a new connection and reads until it is quiet, for what no client library sends. */
    raw: (text) =>
      new Promise((resolve) => {
        const chunks = [];
        const socket = tls.connect({ port, host: HOST, rejectUnauthorized: false }, () => {
          socket.write(text);
        });
        socket.on('data', (chunk) => {
          chunks.push(chunk);
          socket.setTimeout(RAW_QUIET_MS);
        });
        socket.setTimeout(3_000);
        socket.on('timeout', () => socket.destroy());
        // A reset after the answer is how a server drops a body it does not read.
        socket.on('error', () => undefined);
        socket.on('close', () => resolve(parseRaw(Buffer.concat(chunks).toString('utf8'))));
      }),
  };
}

function pairs(rawHeaders) {
  const list = [];
  for (let i = 0; i < rawHeaders.length; i += 2) {
    list.push([rawHeaders[i].toLowerCase(), rawHeaders[i + 1]]);
  }
  return list;
}

function parseRaw(answer) {
  const split = answer.indexOf('\r\n\r\n');
  const [first = '', ...lines] = answer.slice(0, split < 0 ? undefined : split).split('\r\n');
  const headers = lines.filter(Boolean).map((line) => {
    const at = line.indexOf(':');
    return [line.slice(0, at).toLowerCase(), line.slice(at + 1).trim()];
  });
  const length = headers.find(([name]) => name === 'content-length')?.[1];
  const body = Buffer.from(split < 0 ? '' : answer.slice(split + 4));
  return {
    status: Number(first.split(' ')[1] ?? 0),
    headers,
    text: body.subarray(0, length === undefined ? undefined : Number(length)).toString('utf8'),
  };
}
