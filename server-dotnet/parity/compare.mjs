const NOW_WINDOW_MS = 10 * 60_000;
const ISO_TIME = /"([A-Za-z]+)":"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)"/g;
const TOKEN_COOKIE = /^(mf_session|XSRF-TOKEN)=[A-Za-z0-9_-]{43};/;
const FILE_TAG = /^(W\/)?"[0-9a-f-]+"$/;
const SECONDS_HEADERS = new Set(['x-ratelimit-reset', 'retry-after']);

/** Log fields that hold a clock, a process or the words of a runtime. */
const LOG_NOISE = new Set(['time', 'pid', 'hostname', 'responseTime', 'waitedMs', 'port']);

/** Counts what was replaced by a mark, so the report shows what was not compared. */
export function createMasks() {
  const counts = new Map();
  return {
    counts,
    add: (name) => counts.set(name, (counts.get(name) ?? 0) + 1),
  };
}

/** The part of an answer that must be the same on both servers. */
export function comparable(answer, masks) {
  const headers = answer.headers.map(([name, value]) => {
    if (name === 'date') {
      masks.add('header date');
      return [name, Number.isNaN(Date.parse(value)) ? value : '<date>'];
    }
    // Each server has its own way to name a version of a file.
    if (name === 'etag' && FILE_TAG.test(value)) {
      masks.add('header etag');
      return [name, '<etag>'];
    }
    if (name === 'set-cookie' && TOKEN_COOKIE.test(value)) {
      masks.add('cookie token');
      return [name, value.replace(TOKEN_COOKIE, '$1=<token>;')];
    }
    return [name, value];
  });
  const text = answer.text.replace(ISO_TIME, (whole, field, time) => {
    if (Math.abs(Date.now() - Date.parse(time)) > NOW_WINDOW_MS) return whole;
    masks.add(`time ${field}`);
    return `"${field}":"<now>"`;
  });
  return { status: answer.status, headers: byName(headers), text };
}

/** The order of two different headers means nothing; the order of two cookies stays. */
function byName(headers) {
  return headers
    .map((header, index) => ({ header, index }))
    .sort((a, b) => compareText(a.header[0], b.header[0]) || a.index - b.index)
    .map(({ header }) => header);
}

function compareText(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Lists what differs between two answers; nothing when they are the same. */
export function differences(node, dotnet) {
  const found = [];
  if (node.status !== dotnet.status) found.push(['status', node.status, dotnet.status]);
  if (node.text !== dotnet.text) found.push(['body', node.text, dotnet.text]);
  const names = new Set([...node.headers, ...dotnet.headers].map(([name]) => name));
  for (const name of names) {
    const [left, right] = [node, dotnet].map((answer) =>
      answer.headers.filter(([other]) => other === name).map(([, value]) => value),
    );
    if (!sameHeader(name, left, right)) found.push([`header ${name}`, left, right]);
  }
  return found;
}

function sameHeader(name, left, right) {
  if (left.length !== right.length) return false;
  return left.every((value, i) =>
    SECONDS_HEADERS.has(name)
      ? /^\d+$/.test(right[i]) && Math.abs(Number(value) - Number(right[i])) <= 1
      : value === right[i],
  );
}

/** One log line without what differs between two runs of one server. */
export function comparableLog(entry) {
  const kept = Object.entries(entry)
    .filter(([name]) => !LOG_NOISE.has(name))
    .map(([name, value]) => [name, name === 'err' ? comparableError(value) : value]);
  const line = Object.fromEntries(kept);
  if (line.req !== undefined) {
    const { remotePort, remoteAddress } = line.req;
    line.req = { ...line.req, remotePort: typeof remotePort, remoteAddress: near(remoteAddress) };
  }
  return JSON.stringify(line, Object.keys(flatten(line)).sort());
}

/** A server in a container sees the address of its network's gateway for a caller on this Mac. */
function near(address) {
  return /^(127\.0\.0\.1|(172|192)\.[\d.]+)$/.test(address) ? '<this Mac>' : address;
}

/** The names of the error types and their words are those of the runtime, except in PostgreSQL. */
function comparableError(error) {
  const { code, constraint } = error;
  return /^\w{5}$/.test(code ?? '') ? { code, constraint } : {};
}

function flatten(value, names = {}) {
  if (typeof value !== 'object' || value === null) return names;
  for (const [name, inner] of Object.entries(value)) {
    names[name] = true;
    flatten(inner, names);
  }
  return names;
}
