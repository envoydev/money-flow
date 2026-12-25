import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { AppError, type Reason, type ReasonParams } from '../http/errors.ts';
import {
  DAY_PATTERN,
  FOREIGN_KEY_VIOLATION,
  ID_PATTERN,
  MAX_AMOUNT,
  pgErrorOf,
  realDay,
  UNIQUE_VIOLATION,
} from '../http/validation.ts';
import {
  type BalanceCount,
  createStorage,
  deleteStorage,
  listStorages,
  MAX_STORAGES,
  setBalance,
  STORAGE_KINDS,
  type StorageChange,
  type StorageKind,
  updateStorage,
} from './repository.ts';

export interface StoragesPluginOptions {
  readonly pool: pg.Pool;
}

const MAX_NAME = 100;
const MAX_OPENINGS = 10;
const RESTRICT_VIOLATION = '23001';
const NAME_TAKEN = 'A storage with this name already exists.';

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

const idParams = {
  type: 'object',
  additionalProperties: false,
  required: ['id'],
  properties: { id: { type: 'string', pattern: ID_PATTERN } },
} as const;

const updateSchema = {
  params: idParams,
  body: {
    type: 'object',
    additionalProperties: false,
    minProperties: 1,
    properties: {
      name: { type: 'string', maxLength: 1000 },
      archived: { type: 'boolean' },
    },
  },
} as const;

const listSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: { today: { type: 'string', pattern: DAY_PATTERN } },
  },
} as const;

const balanceSchema = {
  params: idParams,
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['currency', 'amountMinor', 'today'],
    properties: {
      currency: { type: 'string', pattern: '^[A-Z]{3}$' },
      amountMinor: { type: 'integer', minimum: -MAX_AMOUNT, maximum: MAX_AMOUNT },
      today: { type: 'string', pattern: DAY_PATTERN },
    },
  },
} as const;

const deleteSchema = { params: idParams } as const;

function validName(raw: string): string {
  const name = raw.trim();
  const message = `name must be 1 to ${MAX_NAME} characters.`;
  if (name.length < 1) throw invalid('name_blank', message);
  if (name.length > MAX_NAME) throw invalid('name_too_long', message, { max: MAX_NAME });
  return name;
}

function notFound(): AppError {
  return new AppError(404, 'not_found', 'No such storage.', 'storage_missing');
}

function invalid(
  reason: Reason,
  message: string,
  params?: ReasonParams,
  cause?: unknown,
): AppError {
  return new AppError(400, 'validation_failed', message, reason, params, cause);
}

export const storagesPlugin = fp<StoragesPluginOptions>(
  async (app, { pool }) => {
    app.get<{ Querystring: { today?: string } }>(
      '/api/storages',
      { schema: listSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const { today } = request.query;
        if (today !== undefined) realDay(today, 'today');
        return { items: await listStorages(pool, user.id, today) };
      },
    );

    app.post<{ Body: CreateBody }>(
      '/api/storages',
      { schema: createSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const name = validName(request.body.name);
        const openings = request.body.openings ?? [];
        if (new Set(openings.map((o) => o.currency)).size !== openings.length) {
          throw invalid('opening_duplicate', 'Each currency may have one opening amount.');
        }
        let result: Awaited<ReturnType<typeof createStorage>>;
        try {
          result = await createStorage(pool, user.id, { name, kind: request.body.kind, openings });
        } catch (error) {
          const pgError = pgErrorOf(error);
          if (pgError?.code === UNIQUE_VIOLATION) {
            throw new AppError(409, 'conflict', NAME_TAKEN, 'storage_name_taken', undefined, error);
          }
          if (pgError?.code === FOREIGN_KEY_VIOLATION)
            throw invalid('currency_unknown', 'Unknown currency.', undefined, error);
          throw error;
        }
        if (!result.ok)
          throw invalid('storages_full', `You can keep at most ${MAX_STORAGES} storages.`, {
            max: MAX_STORAGES,
          });
        request.log.info({ userId: user.id, storageId: result.storage.id }, 'storage created');
        return reply.code(201).send(result.storage);
      },
    );

    app.patch<{ Params: { id: string }; Body: StorageChange }>(
      '/api/storages/:id',
      { schema: updateSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const id = Number(request.params.id);
        const { name, archived } = request.body;
        const change: StorageChange = {
          ...(name === undefined ? {} : { name: validName(name) }),
          ...(archived === undefined ? {} : { archived }),
        };
        let updated: boolean;
        try {
          updated = await updateStorage(pool, user.id, id, change);
        } catch (error) {
          if (pgErrorOf(error)?.code === UNIQUE_VIOLATION) {
            throw new AppError(409, 'conflict', NAME_TAKEN, 'storage_name_taken', undefined, error);
          }
          throw error;
        }
        if (!updated) throw notFound();
        request.log.info(
          {
            userId: user.id,
            storageId: id,
            renamed: change.name !== undefined,
            ...(change.archived === undefined ? {} : { archived: change.archived }),
          },
          'storage updated',
        );
        return reply.code(204).send();
      },
    );

    app.put<{ Params: { id: string }; Body: BalanceCount }>(
      '/api/storages/:id/balance',
      { schema: balanceSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const id = Number(request.params.id);
        realDay(request.body.today, 'today');
        let saved: boolean;
        try {
          saved = await setBalance(pool, user.id, id, request.body);
        } catch (error) {
          if (pgErrorOf(error)?.code === FOREIGN_KEY_VIOLATION)
            throw invalid('currency_unknown', 'Unknown currency.', undefined, error);
          throw error;
        }
        if (!saved) throw notFound();
        request.log.info({ userId: user.id, storageId: id }, 'storage balance set');
        return reply.code(204).send();
      },
    );

    app.delete<{ Params: { id: string } }>(
      '/api/storages/:id',
      { schema: deleteSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const id = Number(request.params.id);
        let deleted: boolean;
        try {
          deleted = await deleteStorage(pool, user.id, id);
        } catch (error) {
          if (pgErrorOf(error)?.code === RESTRICT_VIOLATION) {
            request.log.info({ userId: user.id, storageId: id }, 'storage delete refused');
            throw new AppError(
              409,
              'conflict',
              'Records still use this storage. Delete them first.',
              'storage_in_use',
              undefined,
              error,
            );
          }
          throw error;
        }
        if (!deleted) throw notFound();
        request.log.info({ userId: user.id, storageId: id }, 'storage deleted');
        return reply.code(204).send();
      },
    );
  },
  { name: 'storages', dependencies: ['auth'] },
);
