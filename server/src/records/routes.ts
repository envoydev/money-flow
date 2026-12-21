import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { AppError, type Reason, type ReasonParams } from '../http/errors.ts';
import {
  ID_PATTERN,
  isRealDay,
  MAX_AMOUNT,
  MAX_NAME,
  NO_BLOCK,
  parseName,
  pgErrorOf,
} from '../http/validation.ts';
import {
  type Classification,
  classifyRecord,
  createRecord,
  deleteRecord,
  DIRECTIONS,
  type Direction,
  findRecord,
  listRecords,
  type Position,
} from './repository.ts';

export interface RecordsPluginOptions {
  readonly pool: pg.Pool;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_LABEL = 200;
const DAY_PATTERN = '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
const MAX_LABELS = 20;
const FOREIGN_KEY_VIOLATION = '23503';
const STORAGE_FOREIGN_KEY = 'records_storage_fkey';
const STORAGE_DIRECTIONS: readonly Direction[] = ['income', 'spend'];

interface ListQuery {
  readonly limit?: string;
  readonly cursor?: string;
  readonly period?: string;
  readonly category?: string;
}

interface ClassifyBody {
  readonly category: string | null;
  readonly labels: readonly string[];
  readonly counted?: boolean;
}

interface CreateBody {
  readonly occurredOn: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly direction: Direction;
  readonly label?: string;
  readonly storageId?: number;
  readonly category?: string | null;
  readonly labels?: readonly string[];
  readonly unsettledCellId?: number;
  readonly counted?: boolean;
}

const categorySchema = { type: ['string', 'null'], maxLength: 200 } as const;
const labelsSchema = {
  type: 'array',
  maxItems: 100,
  items: { type: 'string', maxLength: 200 },
} as const;

const listSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      limit: { type: 'string', pattern: '^[0-9]{1,3}$' },
      cursor: { type: 'string', minLength: 1, maxLength: 200, pattern: '^[A-Za-z0-9_-]+$' },
      period: { type: 'string', pattern: DAY_PATTERN },
      category: { type: 'string', minLength: 1, maxLength: MAX_NAME },
    },
  },
} as const;

const createSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['occurredOn', 'amountMinor', 'currency', 'direction'],
    properties: {
      occurredOn: { type: 'string', pattern: DAY_PATTERN },
      amountMinor: {
        type: 'integer',
        minimum: -MAX_AMOUNT,
        maximum: MAX_AMOUNT,
        not: { const: 0 },
      },
      currency: { type: 'string', pattern: '^[A-Z]{3}$' },
      direction: { type: 'string', enum: DIRECTIONS },
      label: { type: 'string', maxLength: 1000 },
      storageId: { type: 'integer', minimum: 1, maximum: MAX_AMOUNT },
      category: categorySchema,
      labels: labelsSchema,
      unsettledCellId: { type: 'integer', minimum: 1, maximum: MAX_AMOUNT },
      counted: { type: 'boolean' },
    },
  },
} as const;

const idSchema = {
  params: {
    type: 'object',
    additionalProperties: false,
    required: ['id'],
    properties: { id: { type: 'string', pattern: ID_PATTERN } },
  },
} as const;

const classifySchema = {
  params: idSchema.params,
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['category', 'labels'],
    properties: { category: categorySchema, labels: labelsSchema, counted: { type: 'boolean' } },
  },
} as const;

function invalid(reason: Reason, message: string, params?: ReasonParams): AppError {
  return new AppError(400, 'validation_failed', message, reason, params);
}

function isRecordId(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= MAX_AMOUNT;
}

function encodeCursor(position: Position): string {
  return Buffer.from(JSON.stringify({ d: position.periodStart, i: position.id })).toString(
    'base64url',
  );
}

function decodeCursor(cursor: string): Position {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalid('cursor_invalid', 'The page cursor is not valid.');
  }
  if (typeof parsed !== 'object' || parsed === null || !('d' in parsed) || !('i' in parsed)) {
    throw invalid('cursor_invalid', 'The page cursor is not valid.');
  }
  if (!isRealDay(parsed.d) || !isRecordId(parsed.i))
    throw invalid('cursor_invalid', 'The page cursor is not valid.');
  return { periodStart: parsed.d, id: parsed.i };
}

function parseLimit(value: string | undefined): number {
  if (value === undefined) return DEFAULT_LIMIT;
  const limit = Number(value);
  if (limit < 1 || limit > MAX_LIMIT)
    throw invalid('limit_range', `limit must be between 1 and ${MAX_LIMIT}.`, { max: MAX_LIMIT });
  return limit;
}

function parseClassification(
  category: string | null | undefined,
  labels: readonly string[] | undefined,
): Classification {
  const block =
    category === undefined || category === null ? null : parseName(category, 'category');
  const names = [...new Set((labels ?? []).map((label) => parseName(label, 'label')))];
  if (names.length > MAX_LABELS) {
    throw invalid('too_many_labels', `A record takes at most ${MAX_LABELS} labels.`, {
      max: MAX_LABELS,
    });
  }
  return { category: block, labels: names };
}

function parseFilterCategory(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  return value === NO_BLOCK ? null : value;
}

function notFound(): AppError {
  return new AppError(404, 'not_found', 'No such record.', 'record_missing');
}

export const recordsPlugin = fp<RecordsPluginOptions>(
  async (app, { pool }) => {
    app.get<{ Querystring: ListQuery }>(
      '/api/records',
      { schema: listSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const limit = parseLimit(request.query.limit);
        const after =
          request.query.cursor === undefined ? null : decodeCursor(request.query.cursor);
        const period = request.query.period ?? null;
        if (period !== null && !isRealDay(period))
          throw invalid('not_a_day', 'period must be a real day.');
        const category = parseFilterCategory(request.query.category);
        const rows = await listRecords(
          pool,
          user.id,
          limit + 1,
          after,
          category === undefined ? { period } : { period, category },
        );
        const items = rows.slice(0, limit);
        const last = items.at(-1);
        const nextCursor =
          rows.length > limit && last
            ? encodeCursor({ periodStart: last.periodStart, id: last.id })
            : null;
        return { items, nextCursor };
      },
    );

    app.post<{ Body: CreateBody }>(
      '/api/records',
      { schema: createSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const body = request.body;
        if (!isRealDay(body.occurredOn))
          throw invalid('not_a_day', 'occurredOn must be a real day.');
        const label = body.label?.trim() ?? '';
        if (label.length > MAX_LABEL)
          throw invalid('name_too_long', `label must be at most ${MAX_LABEL} characters.`, {
            max: MAX_LABEL,
          });
        const storageId = body.storageId ?? null;
        if (storageId !== null && !STORAGE_DIRECTIONS.includes(body.direction)) {
          throw invalid('storage_needs_direction', 'Only a spend or an income can name a storage.');
        }
        const unsettledCellId = body.unsettledCellId ?? null;
        try {
          const result = await createRecord(pool, user.id, {
            occurredOn: body.occurredOn,
            amountMinor: body.amountMinor,
            currency: body.currency,
            direction: body.direction,
            label: label === '' ? null : label,
            storageId,
            unsettledCellId,
            counted: body.counted ?? true,
            ...parseClassification(body.category, body.labels),
          });
          if (result.kind === 'no_cell')
            throw new AppError(404, 'not_found', 'No such sheet cell.', 'cell_missing');
          if (result.kind === 'cell_settled') {
            throw new AppError(
              409,
              'conflict',
              'This sheet cell is already settled.',
              'cell_settled',
            );
          }
          const { record } = result;
          request.log.info(
            { userId: user.id, recordId: record.id, ...(storageId === null ? {} : { storageId }) },
            'record created',
          );
          if (unsettledCellId !== null) {
            request.log.info(
              { userId: user.id, recordId: record.id, unsettledCellId },
              'cell recorded',
            );
          }
          return reply.code(201).send(record);
        } catch (error) {
          const pgError = pgErrorOf(error);
          if (pgError?.code === FOREIGN_KEY_VIOLATION) {
            throw pgError.constraint === STORAGE_FOREIGN_KEY
              ? invalid('storage_unknown', 'Unknown storage.')
              : invalid('currency_unknown', 'Unknown currency.');
          }
          throw error;
        }
      },
    );

    app.get<{ Params: { id: string } }>(
      '/api/records/:id',
      { schema: idSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const record = await findRecord(pool, user.id, Number(request.params.id));
        if (!record) throw notFound();
        return record;
      },
    );

    app.patch<{ Params: { id: string }; Body: ClassifyBody }>(
      '/api/records/:id',
      { schema: classifySchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const id = Number(request.params.id);
        const { category, labels, counted } = request.body;
        const record = await classifyRecord(pool, user.id, id, {
          ...parseClassification(category, labels),
          ...(counted === undefined ? {} : { counted }),
        });
        if (!record) throw notFound();
        request.log.info({ userId: user.id, recordId: id }, 'record classified');
        return record;
      },
    );

    app.delete<{ Params: { id: string } }>(
      '/api/records/:id',
      { schema: idSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const id = Number(request.params.id);
        const result = await deleteRecord(pool, user.id, id);
        if (!result.deleted) {
          request.log.info({ userId: user.id }, 'record delete missed');
          throw notFound();
        }
        request.log.info(
          {
            userId: user.id,
            recordId: id,
            ...(result.moveId === null ? {} : { moveId: result.moveId }),
          },
          'record deleted',
        );
        return reply.code(204).send();
      },
    );
  },
  { name: 'records', dependencies: ['auth'] },
);
