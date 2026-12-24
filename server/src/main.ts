import { readFile } from 'node:fs/promises';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { buildApp } from './app.ts';
import { type Config, ConfigError, type MailConfig, parseConfig } from './config.ts';
import { migrate } from './db/migrate.ts';
import { createPool } from './db/pool.ts';
import type { BaseAppOptions } from './http/base.ts';
import { loggedError } from './http/logged-error.ts';
import { type AppMail, createSmtpSender } from './mail/sender.ts';
import { seedFirstUser } from './seed/seed.ts';

export interface Running {
  readonly port: number;
  stop(signal?: NodeJS.Signals): Promise<void>;
}

export interface StartOptions {
  readonly logger?: BaseAppOptions['logger'];
}

async function readPem(variable: string, path: string): Promise<Buffer> {
  try {
    return await readFile(path);
  } catch (error) {
    throw new ConfigError(`${variable} could not be read: ${path}`, { cause: error });
  }
}

function listeningPort(app: FastifyInstance): number {
  const address = app.server.address();
  if (address === null || typeof address === 'string') throw new Error('server has no TCP address');
  return address.port;
}

function appMail(config: MailConfig): AppMail {
  if (!config.ready) return config;
  const { smtp, from, appUrl } = config;
  return { ready: true, sender: createSmtpSender(smtp, from), appUrl };
}

export async function start(config: Config, opts: StartOptions = {}): Promise<Running> {
  const [cert, key] = await Promise.all([
    readPem('TLS_CERT_FILE', config.tlsCertFile),
    readPem('TLS_KEY_FILE', config.tlsKeyFile),
  ]);
  let log: FastifyBaseLogger | undefined;
  const pool = createPool(config.pg, { error: (obj, msg) => log?.error(obj, msg) });
  try {
    const app = await buildApp({
      pool,
      staticDir: config.staticDir,
      logger: opts.logger ?? { level: config.logLevel },
      https: { cert, key },
      mail: appMail(config.mail),
    });
    log = app.log;
    if (!config.mail.ready) app.log.warn({ missing: config.mail.keys }, 'email is not set up');
    try {
      await migrate(pool, { log: app.log });
      if (config.seed !== null) await seedFirstUser(pool, config.seed, app.log);
      await app.listen({ host: '0.0.0.0', port: config.port });
    } catch (error) {
      await app.close();
      throw error;
    }
    const port = listeningPort(app);
    app.log.info({ port }, 'listening');
    return {
      port,
      async stop(signal) {
        app.log.info({ signal }, 'shutdown');
        await app.close();
        await pool.end();
      },
    };
  } catch (error) {
    await pool.end();
    throw error;
  }
}

/** The app's own log may not exist yet, or not any more. */
function logFailure(msg: string, error: unknown): void {
  process.stderr.write(`${JSON.stringify({ level: 'error', msg, err: loggedError(error) })}\n`);
}

async function main(): Promise<void> {
  let running: Running;
  try {
    running = await start(parseConfig(process.env));
  } catch (error) {
    logFailure('start failed', error);
    process.exitCode = 1;
    return;
  }
  const shutdown = (signal: NodeJS.Signals): void => {
    running.stop(signal).then(
      () => {
        process.exitCode = 0;
      },
      (error: unknown) => {
        logFailure('shutdown failed', error);
        process.exitCode = 1;
      },
    );
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

if (import.meta.main) {
  await main();
}
