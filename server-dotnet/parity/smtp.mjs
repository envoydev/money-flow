import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { TLSSocket } from 'node:tls';

export const SMTP_USER = 'zz-mailer';

/**
 * A mail server for one of the two servers. It keeps every mail, and `fault` names the step that
 * it refuses: `starttls`, `auth`, `rcpt`, `data`, `drop` or null.
 */
export async function startSmtp({ cert, key }) {
  const secure = { cert: readFileSync(cert), key: readFileSync(key) };
  const state = { fault: null, mails: [], port: 0 };
  const open = new Set();
  const server = createServer((socket) => {
    open.add(socket);
    socket.on('close', () => open.delete(socket)).on('error', () => undefined);
    if (state.fault === 'drop') {
      socket.destroy();
      return;
    }
    talk(socket, { secure, state, encrypted: false });
    socket.write('220 zz ESMTP\r\n');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  state.port = server.address().port;
  state.stop = async () => {
    for (const socket of open) socket.destroy();
    await new Promise((done) => server.close(done));
  };
  return state;
}

function talk(socket, session) {
  const { state } = session;
  const mail = { encrypted: session.encrypted };
  let rest = '';
  let inData = false;
  const say = (line) => socket.write(`${line}\r\n`);
  const onData = (chunk) => {
    rest += chunk.toString('latin1');
    for (;;) {
      const end = inData ? rest.indexOf('\r\n.\r\n') : rest.indexOf('\r\n');
      if (end < 0) return;
      const line = rest.slice(0, end);
      rest = rest.slice(end + (inData ? 5 : 2));
      if (inData) {
        inData = false;
        keep(line);
      } else if (command(line) === 'stop') return;
    }
  };
  socket.on('data', onData);

  function keep(raw) {
    if (state.fault === 'data') return say('554 refused zz-private@example.test');
    state.mails.push({ ...mail, ...parseMail(raw) });
    return say('250 kept');
  }

  function command(line) {
    const verb = line.split(' ')[0].toUpperCase();
    if (verb === 'EHLO') {
      const extras = session.encrypted
        ? ['AUTH PLAIN']
        : state.fault === 'starttls'
          ? []
          : ['STARTTLS'];
      ['zz', ...extras, '8BITMIME'].forEach((text, i, all) =>
        say(`250${i === all.length - 1 ? ' ' : '-'}${text}`),
      );
    } else if (verb === 'STARTTLS' && state.fault === 'starttls') {
      say('502 no such command');
    } else if (verb === 'STARTTLS') {
      say('220 go');
      socket.off('data', onData);
      const encrypted = new TLSSocket(socket, { isServer: true, ...session.secure });
      encrypted.on('error', () => undefined);
      talk(encrypted, { ...session, encrypted: true });
      return 'stop';
    } else if (verb === 'AUTH') {
      if (state.fault === 'auth') say('535 wrong password of zz-private@example.test');
      else {
        mail.user = Buffer.from(line.split(' ')[2] ?? '', 'base64')
          .toString()
          .split('\0')[1];
        say('235 welcome');
      }
    } else if (verb === 'MAIL') {
      mail.from = /<(.*?)>/.exec(line)?.[1];
      say('250 ok');
    } else if (verb === 'RCPT') {
      if (state.fault === 'rcpt') say('550 no mailbox zz-private@example.test');
      else {
        mail.to = /<(.*?)>/.exec(line)?.[1];
        say('250 ok');
      }
    } else if (verb === 'DATA') {
      inData = true;
      say('354 send');
    } else if (verb === 'QUIT') {
      say('221 bye');
      socket.end();
    } else say('250 ok');
    return undefined;
  }
}

/** The parts of a mail that a reader sees; the id, the date and the encoding are those of the library. */
function parseMail(raw) {
  const split = raw.indexOf('\r\n\r\n');
  const headers = new Map(
    raw
      .slice(0, split)
      .replace(/\r\n[ \t]+/g, ' ')
      .split('\r\n')
      .map((line) => [
        line.slice(0, line.indexOf(':')).toLowerCase(),
        line.slice(line.indexOf(':') + 1).trim(),
      ]),
  );
  const [type, ...params] = (headers.get('content-type') ?? '').toLowerCase().split(/;\s*/);
  return {
    header: {
      from: words(headers.get('from')).replaceAll('"', ''),
      to: words(headers.get('to')),
      subject: words(headers.get('subject')),
      type,
      charset: params.find((param) => param.startsWith('charset='))?.replaceAll('"', ''),
      others: [...headers.keys()].filter((name) => /^(cc|bcc|reply-to|x-)/.test(name)),
    },
    text: decode(raw.slice(split + 4), headers.get('content-transfer-encoding') ?? '7bit')
      .replaceAll('\r\n', '\n')
      .trimEnd(),
  };
}

function decode(text, encoding) {
  switch (encoding.toLowerCase()) {
    case 'base64':
      return Buffer.from(text, 'base64').toString('utf8');
    case 'quoted-printable':
      return bytes(text.replace(/=\r\n/g, ''));
    default:
      return Buffer.from(text, 'latin1').toString('utf8');
  }
}

function bytes(quoted) {
  return Buffer.from(
    quoted.replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16))),
    'latin1',
  ).toString('utf8');
}

/** Reads the encoded words of a header (RFC 2047); a character can be cut between two of them. */
function words(value = '') {
  const parts = [];
  const text = value
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/(?:=\?utf-8\?[bq]\?[^?]*\?=)+/gi, (group) => {
      const all = [...group.matchAll(/=\?utf-8\?([bq])\?([^?]*)\?=/gi)].map(([, kind, body]) =>
        kind.toLowerCase() === 'b'
          ? Buffer.from(body, 'base64')
          : Buffer.from(
              body
                .replaceAll('_', ' ')
                .replace(/=([0-9A-F]{2})/gi, (_, hex) =>
                  String.fromCharCode(Number.parseInt(hex, 16)),
                ),
              'latin1',
            ),
      );
      parts.push(Buffer.concat(all).toString('utf8'));
      return `\u0001${parts.length - 1}\u0001`;
    });
  return text.replace(/\u0001(\d+)\u0001/g, (_, i) => parts[Number(i)]);
}
