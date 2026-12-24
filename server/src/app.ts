import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { emailPlugin } from './account/email-routes.ts';
import { resetPlugin } from './account/reset-routes.ts';
import { authPlugin } from './auth/routes.ts';
import { billsPlugin } from './bills/routes.ts';
import { currenciesPlugin } from './currencies/routes.ts';
import { type BaseAppOptions, createBaseApp } from './http/base.ts';
import { envelope } from './http/errors.ts';
import type { AppMail } from './mail/sender.ts';
import { movesPlugin } from './moves/routes.ts';
import { budgetPlugin } from './budget/routes.ts';
import { namesPlugin } from './names/routes.ts';
import { periodsPlugin } from './periods/routes.ts';
import { recordsPlugin } from './records/routes.ts';
import { notFoundHandler, registerStatic } from './static.ts';
import { savingsPlugin } from './savings/routes.ts';
import { storagesPlugin } from './storages/routes.ts';
import { totalsPlugin } from './totals/routes.ts';
import { workbookPlugin } from './workbook/routes.ts';

export interface AppDeps {
  readonly pool: pg.Pool;
  readonly staticDir: string | null;
  readonly logger?: BaseAppOptions['logger'];
  readonly https?: BaseAppOptions['https'];
  /** Absent means that email is not set up. */
  readonly mail?: AppMail;
}

const HEALTH_TIMEOUT_MS = 2000;

async function databaseFailure(pool: pg.Pool): Promise<unknown> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<unknown>((resolve) => {
    const late = new Error(`no answer in ${HEALTH_TIMEOUT_MS} ms`);
    timer = setTimeout(() => resolve(late), HEALTH_TIMEOUT_MS);
  });
  const probe = pool.query('SELECT 1').then(
    () => null,
    (error: unknown) => error,
  );
  try {
    return await Promise.race([probe, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = createBaseApp({
    notFound: notFoundHandler(deps.staticDir),
    ...(deps.logger === undefined ? {} : { logger: deps.logger }),
    ...(deps.https === undefined ? {} : { https: deps.https }),
  });

  const mail = deps.mail ?? { ready: false, keys: [] };

  await app.register(authPlugin, { pool: deps.pool });
  await app.register(emailPlugin, { pool: deps.pool, mail });
  await app.register(resetPlugin, { pool: deps.pool, mail });
  await app.register(currenciesPlugin, { pool: deps.pool });
  await app.register(recordsPlugin, { pool: deps.pool });
  await app.register(storagesPlugin, { pool: deps.pool });
  await app.register(movesPlugin, { pool: deps.pool });
  await app.register(totalsPlugin, { pool: deps.pool });
  await app.register(periodsPlugin, { pool: deps.pool });
  await app.register(namesPlugin, { pool: deps.pool });
  await app.register(budgetPlugin, { pool: deps.pool });
  await app.register(billsPlugin, { pool: deps.pool });
  await app.register(savingsPlugin, { pool: deps.pool });
  await app.register(workbookPlugin, { pool: deps.pool });

  app.get('/api/health', async (request, reply) => {
    const failure = await databaseFailure(deps.pool);
    if (failure === null) return { status: 'ok' };
    request.log.warn({ err: failure }, 'health check failed');
    return reply.code(503).send(envelope('internal', 'The database does not answer.'));
  });

  if (deps.staticDir !== null) await registerStatic(app, deps.staticDir);

  return app;
}
