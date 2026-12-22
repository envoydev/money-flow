import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { AppError, type Reason } from '../http/errors.ts';
import { isRealDay, MAX_AMOUNT, pgErrorOf } from '../http/validation.ts';
import { createMove, type NewMove } from './repository.ts';

export interface MovesPluginOptions {
  readonly pool: pg.Pool;
}

const FOREIGN_KEY_VIOLATION = '23503';
const STORAGE_FOREIGN_KEY = 'records_storage_fkey';

const sideSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['storageId', 'amountMinor', 'currency'],
  properties: {
    storageId: { type: 'integer', minimum: 1, maximum: MAX_AMOUNT },
    amountMinor: { type: 'integer', minimum: 1, maximum: MAX_AMOUNT },
    currency: { type: 'string', pattern: '^[A-Z]{3}$' },
  },
} as const;

const createSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['occurredOn', 'from', 'to'],
    properties: {
      occurredOn: { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' },
      from: sideSchema,
      to: sideSchema,
    },
  },
} as const;

function invalid(reason: Reason, message: string, cause?: unknown): AppError {
  return new AppError(400, 'validation_failed', message, reason, undefined, cause);
}

export const movesPlugin = fp<MovesPluginOptions>(
  async (app, { pool }) => {
    app.post<{ Body: NewMove }>(
      '/api/moves',
      { schema: createSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const { occurredOn, from, to } = request.body;
        if (!isRealDay(occurredOn)) throw invalid('not_a_day', 'occurredOn must be a real day.');
        if (from.storageId === to.storageId && from.currency === to.currency) {
          throw invalid(
            'move_needs_difference',
            'A move needs another storage or another currency.',
          );
        }
        try {
          const move = await createMove(pool, user.id, { occurredOn, from, to });
          request.log.info(
            {
              userId: user.id,
              moveId: move.id,
              fromStorageId: from.storageId,
              toStorageId: to.storageId,
            },
            'move created',
          );
          return reply.code(201).send(move);
        } catch (error) {
          const pgError = pgErrorOf(error);
          if (pgError?.code === FOREIGN_KEY_VIOLATION) {
            throw pgError.constraint === STORAGE_FOREIGN_KEY
              ? invalid('storage_unknown', 'Unknown storage.', error)
              : invalid('currency_unknown', 'Unknown currency.', error);
          }
          throw error;
        }
      },
    );
  },
  { name: 'moves', dependencies: ['auth'] },
);
