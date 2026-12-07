import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { AppError } from '../http/errors.ts';
import { MAX_AMOUNT, pgErrorOf } from '../http/validation.ts';
import {
  createStorage,
  listStorages,
  MAX_STORAGES,
  STORAGE_KINDS,
  type StorageKind,
} from './repository.ts';

export interface StoragesPluginOptions {
  readonly pool: pg.Pool;
}

const MAX_NAME = 100;
const MAX_OPENINGS = 10;
const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';

interface CreateBody {
  readonly name: string;
  readonly kind: StorageKind;
  readonly openings?: readonly { readonly currency: string; readonly amountMinor: number }[];
}

const createSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'kind'],
    properties: {
      name: { type: 'string', maxLength: 1000 },
      kind: { type: 'string', enum: STORAGE_KINDS },
      openings: {
        type: 'array',
        maxItems: MAX_OPENINGS,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['currency', 'amountMinor'],
          properties: {
            currency: { type: 'string', pattern: '^[A-Z]{3}$' },
            amountMinor: {
              type: 'integer',
              minimum: -MAX_AMOUNT,
              maximum: MAX_AMOUNT,
              not: { const: 0 },
            },
          },
        },
      },
    },
  },
} as const;

function invalid(message: string): AppError {
  return new AppError(400, 'validation_failed', message);
}

export const storagesPlugin = fp<StoragesPluginOptions>(
  async (app, { pool }) => {
    app.get('/api/storages', { onRequest: app.requireAuth }, async (request) => {
      const { user } = authOf(request);
      return { items: await listStorages(pool, user.id) };
    });

    app.post<{ Body: CreateBody }>(
      '/api/storages',
      { schema: createSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const name = request.body.name.trim();
        if (name.length < 1 || name.length > MAX_NAME) {
          throw invalid(`name must be 1 to ${MAX_NAME} characters.`);
        }
        const openings = request.body.openings ?? [];
        if (new Set(openings.map((o) => o.currency)).size !== openings.length) {
          throw invalid('Each currency may have one opening amount.');
        }
        let result: Awaited<ReturnType<typeof createStorage>>;
        try {
          result = await createStorage(pool, user.id, { name, kind: request.body.kind, openings });
        } catch (error) {
          const pgError = pgErrorOf(error);
          if (pgError?.code === UNIQUE_VIOLATION) {
            throw new AppError(409, 'conflict', 'A storage with this name already exists.');
          }
          if (pgError?.code === FOREIGN_KEY_VIOLATION) throw invalid('Unknown currency.');
          throw error;
        }
        if (!result.ok) throw invalid(`You can keep at most ${MAX_STORAGES} storages.`);
        request.log.info({ userId: user.id, storageId: result.storage.id }, 'storage created');
        return reply.code(201).send(result.storage);
      },
    );
  },
  { name: 'storages', dependencies: ['auth'] },
);
