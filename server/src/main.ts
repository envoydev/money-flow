import { readFile } from 'node:fs/promises';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { buildApp } from './app.ts';
import { type Config, ConfigError, parseConfig } from './config.ts';
import { migrate } from './db/migrate.ts';
import { createPool } from './db/pool.ts';
import { seedFirstUser } from './seed/seed.ts';

export interface Running {
  readonly port: number;
  stop(): Promise<void>;
}

export interface StartOptions {
  readonly logger?: boolean;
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
      logger: opts.logger === false ? false : { level: config.logLevel },
      https: { cert, key },
    });
    log = app.log;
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
      async stop() {
        await app.close();
        await pool.end();
      },
    };
  } catch (error) {
    await pool.end();
    throw error;
  }
}

function logStartFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `${JSON.stringify({ level: 'error', msg: 'start failed', err: message })}\n`,
  );
}

async function main(): Promise<void> {
  let running: Running;
  try {
    running = await start(parseConfig(process.env));
  } catch (error) {
    logStartFailure(error);
    process.exitCode = 1;
    return;
  }
  const shutdown = (signal: NodeJS.Signals): void => {
    process.stdout.write(`${JSON.stringify({ level: 'info', msg: 'shutdown', signal })}\n`);
    running.stop().then(
      () => {
        process.exitCode = 0;
      },
      (error: unknown) => {
        logStartFailure(error);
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
