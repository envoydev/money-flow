import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { AppError } from '../http/errors.ts';
import { isRealDay } from '../http/validation.ts';
import { periodTotals, yearTotals } from './repository.ts';

export interface TotalsPluginOptions {
  readonly pool: pg.Pool;
}

interface TotalsQuery {
  readonly year: string;
}

interface PeriodsQuery {
  readonly end: string;
  readonly count: string;
}

const MAX_YEAR = 9998;

const totalsSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    required: ['year'],
    properties: { year: { type: 'string', pattern: '^[0-9]{4}$' } },
  },
} as const;

const periodsSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    required: ['end', 'count'],
    properties: {
      end: { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' },
      count: { type: 'string', pattern: '^([1-9]|1[0-9]|2[0-4])$' },
    },
  },
} as const;

export const totalsPlugin = fp<TotalsPluginOptions>(
  async (app, { pool }) => {
    app.get<{ Querystring: TotalsQuery }>(
      '/api/totals',
      { schema: totalsSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const year = Number(request.query.year);
        if (year < 1 || year > MAX_YEAR) {
          throw new AppError(
            400,
            'validation_failed',
            `year must be 1 to ${MAX_YEAR}.`,
            'year_range',
            {
              max: MAX_YEAR,
            },
          );
        }
        return yearTotals(pool, user.id, year);
      },
    );

    app.get<{ Querystring: PeriodsQuery }>(
      '/api/totals/periods',
      { schema: periodsSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const { end, count } = request.query;
        if (!isRealDay(end))
          throw new AppError(400, 'validation_failed', 'end must be a real day.', 'not_a_day');
        return { items: await periodTotals(pool, user.id, end, Number(count)) };
      },
    );
  },
  { name: 'totals', dependencies: ['auth'] },
);
