import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { AppError } from '../http/errors.ts';
import {
  DAY_PATTERN,
  FOREIGN_KEY_VIOLATION,
  MAX_AMOUNT,
  pgErrorOf,
  realDay,
} from '../http/validation.ts';
import { addCategory } from '../names/names.ts';
import { MAX_NAME, parseName, parseNameUk } from '../names/parse-name.ts';
import { KIND_PREFIXES } from '../periods/category-kinds.ts';
import { type GoalKey, listSavings, removeGoal, setGoal } from './repository.ts';

export interface SavingsPluginOptions {
  readonly pool: pg.Pool;
}

interface GoalBody extends GoalKey {
  readonly targetMinor: number;
  readonly dueOn: string | null;
}

const MAX_SAVING_NAME = MAX_NAME - KIND_PREFIXES.savings.length;
const DAY = { type: 'string', pattern: DAY_PATTERN } as const;
const CURRENCY = { type: 'string', pattern: '^[A-Z]{3}$' } as const;
const NAME = { type: 'string', maxLength: 200 } as const;

const listSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    required: ['period'],
    properties: { period: DAY },
  },
} as const;

const createSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['name'],
    properties: { name: NAME, nameUk: { ...NAME, type: ['string', 'null'] } },
  },
} as const;

const goalSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['category', 'currency', 'targetMinor', 'dueOn'],
    properties: {
      category: NAME,
      currency: CURRENCY,
      targetMinor: { type: 'integer', minimum: 1, maximum: MAX_AMOUNT },
      dueOn: { ...DAY, type: ['string', 'null'] },
    },
  },
} as const;

const removeSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    required: ['category', 'currency'],
    properties: { category: NAME, currency: CURRENCY },
  },
} as const;

export const savingsPlugin = fp<SavingsPluginOptions>(
  async (app, { pool }) => {
    app.get<{ Querystring: { period: string } }>(
      '/api/savings',
      { schema: listSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        return { items: await listSavings(pool, user.id, realDay(request.query.period, 'period')) };
      },
    );

    app.post<{ Body: { name: string; nameUk?: string | null } }>(
      '/api/savings',
      { schema: createSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const name = parseName(request.body.name, 'category', MAX_SAVING_NAME);
        const added = await addCategory(
          pool,
          user.id,
          `${KIND_PREFIXES.savings}${name}`,
          parseNameUk(request.body.nameUk),
        );
        if (added.created) {
          request.log.info({ userId: user.id, categoryId: added.id }, 'saving created');
        }
        return reply
          .code(added.created ? 201 : 200)
          .send({ category: added.name, created: added.created });
      },
    );

    app.put<{ Body: GoalBody }>(
      '/api/savings/goals',
      { schema: goalSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const { category, currency, targetMinor } = request.body;
        const dueOn = request.body.dueOn === null ? null : realDay(request.body.dueOn, 'dueOn');
        const result = await setGoal(
          pool,
          user.id,
          { category, currency },
          { targetMinor, dueOn },
        ).catch((error: unknown) => {
          if (pgErrorOf(error)?.code !== FOREIGN_KEY_VIOLATION) throw error;
          throw new AppError(
            400,
            'validation_failed',
            'Unknown currency.',
            'currency_unknown',
            undefined,
            error,
          );
        });
        if (result.kind === 'missing') {
          throw new AppError(404, 'not_found', 'No such category.', 'category_missing');
        }
        if (result.kind === 'not-savings') {
          throw new AppError(
            400,
            'validation_failed',
            'Only savings and pots can have a goal.',
            'category_not_savings',
          );
        }
        request.log.info({ userId: user.id, categoryId: result.categoryId }, 'savings goal set');
        return result.goal;
      },
    );

    app.delete<{ Querystring: GoalKey }>(
      '/api/savings/goals',
      { schema: removeSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const categoryId = await removeGoal(pool, user.id, request.query);
        if (categoryId !== null) {
          request.log.info({ userId: user.id, categoryId }, 'savings goal removed');
        }
        return reply.code(204).send();
      },
    );
  },
  { name: 'savings', dependencies: ['auth'] },
);
