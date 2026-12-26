import { comparable, comparableLog, createMasks, differences } from './compare.mjs';

const JSON_TYPE = { 'content-type': 'application/json' };

/** Sends each request to both servers and keeps what differs. */
export function createSession(servers, clients) {
  const masks = createMasks();
  const found = [];
  const seen = { requests: 0, reasons: new Map(), answers: new Map() };

  function check(name, answers, expected) {
    seen.requests += 1;
    const [node, dotnet] = answers.map((answer) => comparable(answer, masks));
    for (const [what, left, right] of differences(node, dotnet)) {
      found.push({ name, what, node: left, dotnet: right });
    }
    if (expected !== undefined && node.status !== expected) {
      found.push({ name, what: 'the case itself: status', node: node.status, dotnet: expected });
    }
    noteReason(node);
    return json(answers[0].text);
  }

  function noteReason({ text }) {
    const reason = json(text)?.error?.reason;
    if (reason !== undefined) seen.reasons.set(reason, (seen.reasons.get(reason) ?? 0) + 1);
  }

  const api = {
    seen,
    found,
    masks,
    servers,
    /** Runs one statement on both databases. */
    async sql(text, values) {
      const [node] = await Promise.all(servers.map(({ pool }) => pool.query(text, values)));
      return node.rows;
    },
    /** Notes a difference that a case finds by itself. */
    note(name, what, node, dotnet) {
      if (node !== dotnet) found.push({ name, what, node, dotnet });
    },
    /**
     * `body` is an object to send as JSON or a text to send as it is; `as` is a signed-in user;
     * `bodies` has one for each server, when a token is in it; `status` is what Node must answer, so
     * a case that does not reach its route counts as failed.
     */
    async send(method, path, options = {}) {
      const { body, bodies, as, headers = {}, status, name = `${method} ${path}` } = options;
      const answers = await Promise.all(
        clients.map((client, i) => {
          const text = textOf(bodies?.[i] ?? body);
          return client.send({
            method,
            path,
            body: text,
            headers: {
              ...(text === undefined
                ? {}
                : { ...JSON_TYPE, 'content-length': Buffer.byteLength(text) }),
              ...(as === undefined ? {} : as[i]),
              ...headers,
            },
          });
        }),
      );
      const route = `${method} ${path.split('?')[0].replace(/\/\d+(?=\/|$)/g, '/:id')}`;
      if (answers[0].status < 300) seen.answers.set(route, (seen.answers.get(route) ?? 0) + 1);
      return check(name, answers, status);
    },
    async raw(name, text, { status } = {}) {
      return check(name, await Promise.all(clients.map((client) => client.raw(text))), status);
    },
    /** Signs a user in on both servers; gives the headers of each session. */
    async signIn(username, password) {
      const body = JSON.stringify({ username, password });
      const answers = await Promise.all(
        clients.map((client) =>
          client.send({ method: 'POST', path: '/api/auth/login', headers: JSON_TYPE, body }),
        ),
      );
      check(`login ${username}`, answers, 200);
      return answers.map(({ headers }) => sessionHeaders(headers));
    },
    /** Waits until both servers wrote a line, for work that goes on after the answer. */
    async waitForLog(msg) {
      await Promise.all(servers.map(({ log }) => log.waitFor(msg)));
      await api.compareLogs(msg);
    },
    /** Compares the log lines that both servers wrote since the last call. */
    async compareLogs(name) {
      await settle(servers);
      const [node, dotnet] = servers.map(({ log }) =>
        byRequest(log.entries.splice(0)).map(comparableLog),
      );
      const length = Math.max(node.length, dotnet.length);
      for (let i = 0; i < length; i += 1) {
        if (node[i] !== dotnet[i]) {
          found.push({
            name: `${name}: log line ${i + 1}`,
            what: 'log',
            node: node[i],
            dotnet: dotnet[i],
          });
          return;
        }
      }
      seen.logLines = (seen.logLines ?? 0) + length;
    },
  };
  return api;
}

/** Two requests at once mix their lines; within one request the order means something. */
function byRequest(entries) {
  const numberOf = ({ reqId }) => (reqId === undefined ? 0 : Number.parseInt(reqId.slice(4), 36));
  return entries.toSorted((a, b) => numberOf(a) - numberOf(b));
}

function textOf(body) {
  return body === undefined || typeof body === 'string' ? body : JSON.stringify(body);
}

function sessionHeaders(headers) {
  const cookies = headers
    .filter(([name]) => name === 'set-cookie')
    .map(([, value]) => value.split(';')[0]);
  const xsrf = cookies.find((cookie) => cookie.startsWith('XSRF-TOKEN='))?.split('=')[1] ?? '';
  return { cookie: cookies.join('; '), 'x-xsrf-token': xsrf };
}

/** The last line of a request comes after its answer. */
async function settle(servers) {
  let before = -1;
  let now = 0;
  while (now !== before) {
    before = now;
    await new Promise((done) => setTimeout(done, 60));
    now = servers.reduce((sum, { log }) => sum + log.entries.length, 0);
  }
}

function json(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
