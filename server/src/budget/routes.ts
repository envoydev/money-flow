import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { AppError } from '../http/errors.ts';
import { isRealDay, MAX_AMOUNT } from '../http/validation.ts';
import { parseName } from '../names/parse-name.ts';
import { budgetForDay, budgetForMonth, copyPlans, setPlan, type PlanChange } from './repository.ts';

export interface BudgetPluginOptions {
  readonly pool: pg.Pool;
}

const MONTH_PATTERN = '^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$';
const DAY_PATTERN = '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';

interface BudgetQuery {
  readonly month?: string;
  readonly day?: string;
}

const budgetSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      month: { type: 'string', pattern: MONTH_PATTERN },
      day: { type: 'string', pattern: DAY_PATTERN },
    },
  },
} as const;

const planSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['month', 'category', 'currency', 'amountMinor'],
    properties: {
      month: { type: 'string', pattern: MONTH_PATTERN },
      category: { type: 'string', maxLength: 200 },
      currency: { type: 'string', pattern: '^[A-Z]{3}$' },
      amountMinor: { type: 'integer', minimum: 0, maximum: MAX_AMOUNT },
    },
  },
} as const;

const copySchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['month'],
    properties: { month: { type: 'string', pattern: MONTH_PATTERN } },
  },
} as const;

export const budgetPlugin = fp<BudgetPluginOptions>(
  async (app, { pool }) => {
    app.get<{ Querystring: BudgetQuery }>(
      '/api/budget',
      { schema: budgetSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const { month, day } = request.query;
        if (month !== undefined && day === undefined) return budgetForMonth(pool, user.id, month);
        if (day === undefined || month !== undefined) {
          throw new AppError(
            400,
            'validation_failed',
            'Give exactly one of month or day.',
            'request_invalid',
          );
        }
        if (!isRealDay(day)) {
          throw new AppError(400, 'validation_failed', 'day must be a real day.', 'not_a_day');
        }
        return budgetForDay(pool, user.id, day);
      },
    );

    app.put<{ Body: PlanChange }>(
      '/api/budget/plans',
      { schema: planSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const { month, category, currency, amountMinor } = request.body;
        const result = await setPlan(pool, user.id, {
          month,
          category: parseName(category, 'category'),
          currency,
          amountMinor,
        });
        if (result.planId !== null) {
          request.log.info(
            { userId: user.id, planId: result.planId, month },
            amountMinor === 0 ? 'plan removed' : 'plan set',
          );
        }
        return result.line;
      },
    );

    app.post<{ Body: { month: string } }>(
      '/api/budget/plans/copy',
      { schema: copySchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const { month } = request.body;
        const result = await copyPlans(pool, user.id, month);
        if (result.copied > 0)
          request.log.info({ userId: user.id, month, count: result.copied }, 'plans copied');
        return result;
      },
    );
  },
  { name: 'budget', dependencies: ['auth'] },
);
