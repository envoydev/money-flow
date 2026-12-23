import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { AppError } from '../http/errors.ts';
import { DAY_PATTERN, realDay } from '../http/validation.ts';
import {
  changeStartDay,
  listNames,
  listPeriods,
  periodBalances,
  periodCategories,
  periodStartDay,
} from './repository.ts';

export interface PeriodsPluginOptions {
  readonly pool: pg.Pool;
}

const listSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    required: ['today'],
    properties: { today: { type: 'string', pattern: DAY_PATTERN } },
  },
} as const;

const periodSchema = {
  params: {
    type: 'object',
    additionalProperties: false,
    required: ['start'],
    properties: { start: { type: 'string', pattern: DAY_PATTERN } },
  },
} as const;

const settingsSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['periodStartDay'],
    properties: { periodStartDay: { type: 'integer', minimum: 1, maximum: 28 } },
  },
} as const;

export const periodsPlugin = fp<PeriodsPluginOptions>(
  async (app, { pool }) => {
    app.get<{ Querystring: { today: string } }>(
      '/api/periods',
      { schema: listSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        return listPeriods(pool, user.id, realDay(request.query.today, 'today'));
      },
    );

    app.get<{ Params: { start: string } }>(
      '/api/periods/:start/categories',
      { schema: periodSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        return periodCategories(pool, user.id, realDay(request.params.start, 'start'));
      },
    );

    app.get<{ Params: { start: string } }>(
      '/api/periods/:start/balances',
      { schema: periodSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        return periodBalances(pool, user.id, realDay(request.params.start, 'start'));
      },
    );

    app.get('/api/names', { onRequest: app.requireAuth }, async (request) => {
      const { user } = authOf(request);
      return listNames(pool, user.id);
    });

    app.get('/api/settings', { onRequest: app.requireAuth }, async (request) => {
      const { user } = authOf(request);
      return { periodStartDay: await periodStartDay(pool, user.id) };
    });

    app.put<{ Body: { periodStartDay: number } }>(
      '/api/settings',
      { schema: settingsSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const change = await changeStartDay(pool, user.id, request.body.periodStartDay);
        request.log.info({ userId: user.id, ...change }, 'period start day changed');
        return change;
      },
    );
  },
  { name: 'periods', dependencies: ['auth'] },
);
