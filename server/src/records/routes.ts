import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { AppError } from '../http/errors.ts';
import { isRealDay, MAX_AMOUNT, pgErrorOf } from '../http/validation.ts';
import {
  createRecord,
  deleteRecord,
  DIRECTIONS,
  type Direction,
  listRecords,
  type MonthRange,
  type Position,
} from './repository.ts';

export interface RecordsPluginOptions {
  readonly pool: pg.Pool;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_LABEL = 200;
const ID_PATTERN = '^[1-9][0-9]{0,14}$';
const DAY_PATTERN = '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
const MONTH_PATTERN = /^([0-9]{4})-(0[1-9]|1[0-2])$/;
const FOREIGN_KEY_VIOLATION = '23503';
const STORAGE_FOREIGN_KEY = 'records_storage_fkey';
const STORAGE_DIRECTIONS: readonly Direction[] = ['income', 'spend'];

interface ListQuery {
  readonly limit?: string;
  readonly cursor?: string;
  readonly month?: string;
}

interface CreateBody {
  readonly occurredOn: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly direction: Direction;
  readonly label?: string;
  readonly storageId?: number;
}

const listSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      limit: { type: 'string', pattern: '^[0-9]{1,3}$' },
      cursor: { type: 'string', minLength: 1, maxLength: 200, pattern: '^[A-Za-z0-9_-]+$' },
      month: { type: 'string', pattern: MONTH_PATTERN.source },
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
    },
  },
} as const;

const deleteSchema = {
  params: {
    type: 'object',
    additionalProperties: false,
    required: ['id'],
    properties: { id: { type: 'string', pattern: ID_PATTERN } },
  },
} as const;

function invalid(message: string): AppError {
  return new AppError(400, 'validation_failed', message);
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
    throw invalid('The page cursor is not valid.');
  }
  if (typeof parsed !== 'object' || parsed === null || !('d' in parsed) || !('i' in parsed)) {
    throw invalid('The page cursor is not valid.');
  }
  if (!isRealDay(parsed.d) || !isRecordId(parsed.i)) throw invalid('The page cursor is not valid.');
  return { periodStart: parsed.d, id: parsed.i };
}

function parseLimit(value: string | undefined): number {
  if (value === undefined) return DEFAULT_LIMIT;
  const limit = Number(value);
  if (limit < 1 || limit > MAX_LIMIT) throw invalid(`limit must be between 1 and ${MAX_LIMIT}.`);
  return limit;
}

function parseMonth(value: string | undefined): MonthRange | null {
  if (value === undefined) return null;
  const match = MONTH_PATTERN.exec(value);
  if (!match) throw invalid('month must look like 2026-03.');
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year < 1) throw invalid('month must look like 2026-03.');
  const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
  const pad = (n: number, width: number): string => String(n).padStart(width, '0');
  return {
    from: `${pad(year, 4)}-${pad(month, 2)}-01`,
    to: `${pad(next.year, 4)}-${pad(next.month, 2)}-01`,
  };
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
        const month = parseMonth(request.query.month);
        const rows = await listRecords(pool, user.id, limit + 1, after, month);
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
        if (!isRealDay(body.occurredOn)) throw invalid('occurredOn must be a real day.');
        const label = body.label?.trim() ?? '';
        if (label.length > MAX_LABEL)
          throw invalid(`label must be at most ${MAX_LABEL} characters.`);
        const storageId = body.storageId ?? null;
        if (storageId !== null && !STORAGE_DIRECTIONS.includes(body.direction)) {
          throw invalid('Only a spend or an income can name a storage.');
        }
        try {
          const record = await createRecord(pool, user.id, {
            occurredOn: body.occurredOn,
            amountMinor: body.amountMinor,
            currency: body.currency,
            direction: body.direction,
            label: label === '' ? null : label,
            storageId,
          });
          request.log.info(
            { userId: user.id, recordId: record.id, ...(storageId === null ? {} : { storageId }) },
            'record created',
          );
          return reply.code(201).send(record);
        } catch (error) {
          const pgError = pgErrorOf(error);
          if (pgError?.code === FOREIGN_KEY_VIOLATION) {
            throw invalid(
              pgError.constraint === STORAGE_FOREIGN_KEY ? 'Unknown storage.' : 'Unknown currency.',
            );
          }
          throw error;
        }
      },
    );

    app.delete<{ Params: { id: string } }>(
      '/api/records/:id',
      { schema: deleteSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const id = Number(request.params.id);
        const result = await deleteRecord(pool, user.id, id);
        if (!result.deleted) {
          request.log.info({ userId: user.id }, 'record delete missed');
          throw new AppError(404, 'not_found', 'No such record.');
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
