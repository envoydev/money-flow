import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestPool, resetDatabase } from '../test/db.ts';
import { anExtraction, writeExtraction } from '../test/extraction.ts';
import { type Config, parsePgConfig } from './config.ts';
import { start } from './main.ts';

let dir: string;
let config: Config;
let ca: string;

beforeAll(async () => {
  const pool = createTestPool();
  await resetDatabase(pool);
  await pool.end();
  dir = await mkdtemp(join(tmpdir(), 'mf-tls-'));
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost',
      '-keyout',
      join(dir, 'key.pem'),
      '-out',
      join(dir, 'cert.pem'),
    ],
    { stdio: 'ignore' },
  );
  ca = readFileSync(join(dir, 'cert.pem'), 'utf8');
  config = {
    port: 0,
    tlsCertFile: join(dir, 'cert.pem'),
    tlsKeyFile: join(dir, 'key.pem'),
    staticDir: null,
    logLevel: 'silent',
    pg: parsePgConfig(process.env),
    seed: null,
    mail: { ready: false, keys: ['SMTP_HOST'] },
  };
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function health(port: number): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path: '/api/health', ca, servername: 'localhost' },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('start', () => {
  it('rejects naming the missing certificate file', async () => {
    const missing = join(dir, 'nope.pem');
    await expect(start({ ...config, tlsCertFile: missing }, { logger: false })).rejects.toThrow(
      /TLS_CERT_FILE.*nope\.pem/,
    );
  });

  it('migrates, serves HTTPS on the given port, and stops cleanly', async () => {
    const running = await start(config, { logger: false });
    try {
      expect(running.port).toBeGreaterThan(0);
      expect(await health(running.port)).toEqual({ status: 200, body: '{"status":"ok"}' });
    } finally {
      await running.stop();
    }
    await expect(health(running.port)).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  });

  it('starts without the mail keys and logs their names', async () => {
    const lines: string[] = [];
    const mail = { ready: false, keys: ['SMTP_HOST', 'APP_URL'] } as const;

    const running = await start(
      { ...config, mail },
      { logger: { level: 'warn', stream: { write: (line: string) => void lines.push(line) } } },
    );
    await running.stop();

    expect(lines.map((line) => JSON.parse(line) as object)).toEqual([
      expect.objectContaining({ msg: 'email is not set up', missing: ['SMTP_HOST', 'APP_URL'] }),
    ]);
  });

  it('seeds the first user before it serves', async () => {
    const seedDir = await writeExtraction(anExtraction());
    const seed = { username: 'zz-owner', password: 'zz-seed-password-long-enough', dir: seedDir };
    const pool = createTestPool();
    try {
      const running = await start({ ...config, seed }, { logger: false });
      try {
        expect((await health(running.port)).status).toBe(200);
      } finally {
        await running.stop();
      }
      const { rows } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
      expect(rows[0]?.n).toBe(1);
    } finally {
      await pool.end();
      await rm(seedDir, { recursive: true, force: true });
    }
  });
});
