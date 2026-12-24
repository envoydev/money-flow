import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { AppError, type Reason, type ReasonParams } from '../http/errors.ts';
import {
  DAY_PATTERN,
  FOREIGN_KEY_VIOLATION,
  ID_PATTERN,
  isRealDay,
  MAX_AMOUNT,
  MAX_NOTE,
  pgErrorOf,
} from '../http/validation.ts';
import { MAX_NAME, NO_NAME, parseName } from '../names/parse-name.ts';
import type { RecordFilter } from './filter.ts';
import {
  type Classification,
  changeRecord,
  type ChangeRefusal,
  type Correction,
  createRecord,
  deleteRecord,
  DIRECTIONS,
  type Direction,
  findRecord,
  listRecords,
  type Position,
} from './repository.ts';
import { parseSaving, savingRefused, savingSchema } from './saving.ts';
import { summarize, summarizeByLabel } from './sums.ts';

export interface RecordsPluginOptions {
  readonly pool: pg.Pool;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_LABELS = 20;
const MAX_TEXT_CATEGORIES = 50;
const STORAGE_FOREIGN_KEY = 'records_storage_fkey';

interface FilterQuery {
  readonly period?: string;
  readonly year?: string;
  readonly category?: string;
  readonly label?: string;
  readonly account?: string;
  readonly flow?: 'deposit' | 'withdraw';
  readonly counted?: 'yes' | 'no';
  readonly cameBack?: 'yes' | 'no';
  readonly planned?: 'yes' | 'no';
  readonly q?: string;
  readonly qc?: string | readonly string[];
}

interface ListQuery extends FilterQuery {
  readonly limit?: string;
  readonly cursor?: string;
}

interface ClassifyBody {
  readonly category: string | null;
  readonly labels: readonly string[];
  readonly counted?: boolean;
  readonly cameBack?: boolean;
  readonly occurredOn?: string;
  readonly amountMinor?: number;
  readonly note?: string | null;
  readonly storageId?: number | null;
  readonly saving?: string | null;
}

interface CreateBody {
  readonly occurredOn: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly direction: Direction;
  readonly note?: string;
  readonly storageId?: number;
  readonly saving?: string | null;
  readonly category?: string | null;
  readonly labels?: readonly string[];
  readonly unsettledCellId?: number;
  readonly counted?: boolean;
  readonly cameBack?: boolean;
}

const categorySchema = { type: ['string', 'null'], maxLength: 200 } as const;
const labelsSchema = {
  type: 'array',
  maxItems: 100,
  items: { type: 'string', maxLength: 200 },
} as const;

const nameSchema = { type: 'string', minLength: 1, maxLength: MAX_NAME } as const;
const yesNoSchema = { type: 'string', enum: ['yes', 'no'] } as const;

const filterProperties = {
  period: { type: 'string', pattern: DAY_PATTERN },
  year: { type: 'string', pattern: '^[1-9][0-9]{3}$' },
  category: nameSchema,
  label: nameSchema,
  account: { type: 'string', pattern: ID_PATTERN },
  flow: { type: 'string', enum: ['deposit', 'withdraw'] },
  counted: yesNoSchema,
  cameBack: yesNoSchema,
  planned: yesNoSchema,
  q: { type: 'string', minLength: 1, maxLength: MAX_NOTE },
  // One value arrives as a string and more as an array; nothing coerces it here.
  qc: { anyOf: [nameSchema, { type: 'array', maxItems: MAX_TEXT_CATEGORIES, items: nameSchema }] },
} as const;

const listSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      limit: { type: 'string', pattern: '^[0-9]{1,3}$' },
      cursor: { type: 'string', minLength: 1, maxLength: 200, pattern: '^[A-Za-z0-9_-]+$' },
      ...filterProperties,
    },
  },
} as const;

const sumsSchema = {
  querystring: { type: 'object', additionalProperties: false, properties: filterProperties },
} as const;

const amountSchema = {
  type: 'integer',
  minimum: -MAX_AMOUNT,
  maximum: MAX_AMOUNT,
  not: { const: 0 },
} as const;

const createSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['occurredOn', 'amountMinor', 'currency', 'direction'],
    properties: {
      occurredOn: { type: 'string', pattern: DAY_PATTERN },
      amountMinor: amountSchema,
      currency: { type: 'string', pattern: '^[A-Z]{3}$' },
      direction: { type: 'string', enum: DIRECTIONS },
      note: { type: 'string', maxLength: 1000 },
      storageId: { type: 'integer', minimum: 1, maximum: MAX_AMOUNT },
      saving: savingSchema,
      category: categorySchema,
      labels: labelsSchema,
      unsettledCellId: { type: 'integer', minimum: 1, maximum: MAX_AMOUNT },
      counted: { type: 'boolean' },
      cameBack: { type: 'boolean' },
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
    properties: {
      category: categorySchema,
      labels: labelsSchema,
      counted: { type: 'boolean' },
      cameBack: { type: 'boolean' },
      occurredOn: { type: 'string', pattern: DAY_PATTERN },
      amountMinor: amountSchema,
      note: { type: ['string', 'null'], maxLength: 1000 },
      storageId: { type: ['integer', 'null'], minimum: 1, maximum: MAX_AMOUNT },
      saving: savingSchema,
    },
  },
} as const;

function invalid(
  reason: Reason,
  message: string,
  params?: ReasonParams,
  cause?: unknown,
): AppError {
  return new AppError(400, 'validation_failed', message, reason, params, cause);
}

function isRecordId(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= MAX_AMOUNT;
}

function encodeCursor(position: Position): string {
  return Buffer.from(
    JSON.stringify({ d: position.periodStart, o: position.day, i: position.id }),
  ).toString('base64url');
}

function decodeCursor(cursor: string): Position {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalid('cursor_invalid', 'The page cursor is not valid.');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('d' in parsed) ||
    !('o' in parsed) ||
    !('i' in parsed)
  ) {
    throw invalid('cursor_invalid', 'The page cursor is not valid.');
  }
  if (!isRealDay(parsed.d) || !isRealDay(parsed.o) || !isRecordId(parsed.i))
    throw invalid('cursor_invalid', 'The page cursor is not valid.');
  return { periodStart: parsed.d, day: parsed.o, id: parsed.i };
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
  const categoryName =
    category === undefined || category === null ? null : parseName(category, 'category');
  const names = [...new Set((labels ?? []).map((label) => parseName(label, 'label')))];
  if (names.length > MAX_LABELS) {
    throw invalid('too_many_labels', `A record takes at most ${MAX_LABELS} labels.`, {
      max: MAX_LABELS,
    });
  }
  return { category: categoryName, labels: names };
}

function parseNote(value: string | null | undefined): string | null {
  const note = value?.trim() ?? '';
  if (note.length > MAX_NOTE)
    throw invalid('note_too_long', `A note must be at most ${MAX_NOTE} characters.`, {
      max: MAX_NOTE,
    });
  return note === '' ? null : note;
}

function parseCorrection(body: ClassifyBody): Correction | null {
  const { occurredOn, amountMinor, note, storageId, saving } = body;
  if (occurredOn !== undefined && !isRealDay(occurredOn))
    throw invalid('not_a_day', 'occurredOn must be a real day.');
  const correction = {
    ...(occurredOn === undefined ? {} : { occurredOn }),
    ...(amountMinor === undefined ? {} : { amountMinor }),
    ...(note === undefined ? {} : { note: parseNote(note) }),
    ...(storageId === undefined ? {} : { storageId }),
    ...(saving === undefined ? {} : { saving: parseSaving(saving) }),
  };
  return Object.keys(correction).length === 0 ? null : correction;
}

function storageNeedsDirection(): AppError {
  return invalid(
    'storage_needs_direction',
    'Only a spend, an income or a savings move can name a storage.',
  );
}

function referenceError(error: unknown): unknown {
  const pgError = pgErrorOf(error);
  if (pgError?.code !== FOREIGN_KEY_VIOLATION) return error;
  return pgError.constraint === STORAGE_FOREIGN_KEY
    ? invalid('storage_unknown', 'Unknown storage.', undefined, error)
    : invalid('currency_unknown', 'Unknown currency.', undefined, error);
}

function changeRefused(why: ChangeRefusal): AppError {
  switch (why) {
    case 'missing':
      return notFound();
    case 'sheet_record':
      return new AppError(409, 'conflict', 'This record comes from a sheet.', 'sheet_record');
    case 'move_leg':
      return new AppError(409, 'conflict', 'This record is one side of a move.', 'move_leg');
    case 'storage_needs_direction':
      return storageNeedsDirection();
    case 'saving_needs_spend':
    case 'saving_unknown':
      return savingRefused(why);
  }
}

function parseFilter(query: FilterQuery): RecordFilter {
  const { period, year, category, label, account, flow, counted, cameBack, planned, q, qc } = query;
  if (period !== undefined && !isRealDay(period))
    throw invalid('not_a_day', 'period must be a real day.');
  return {
    ...(period === undefined ? {} : { period }),
    ...(year === undefined ? {} : { year: Number(year) }),
    ...(category === undefined ? {} : { category: category === NO_NAME ? null : category }),
    ...(label === undefined ? {} : { label: label === NO_NAME ? null : label }),
    ...(account === undefined ? {} : { account: Number(account) }),
    ...(flow === undefined ? {} : { flow }),
    ...(counted === undefined ? {} : { counted: counted === 'yes' }),
    ...(cameBack === undefined ? {} : { cameBack: cameBack === 'yes' }),
    ...(planned === undefined ? {} : { planned: planned === 'yes' }),
    ...(q === undefined ? {} : { text: q }),
    ...(qc === undefined ? {} : { textCategories: typeof qc === 'string' ? [qc] : qc }),
  };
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
        const rows = await listRecords(pool, user.id, limit + 1, after, parseFilter(request.query));
        const items = rows.slice(0, limit);
        const last = items.at(-1);
        const nextCursor =
          rows.length > limit && last
            ? encodeCursor({
                periodStart: last.periodStart,
                day: last.occurredOn ?? last.periodStart,
                id: last.id,
              })
            : null;
        return { items, nextCursor };
      },
    );

    app.get<{ Querystring: FilterQuery }>(
      '/api/records/summary',
      { schema: sumsSchema, onRequest: app.requireAuth },
      async (request) => summarize(pool, authOf(request).user.id, parseFilter(request.query)),
    );

    app.get<{ Querystring: FilterQuery }>(
      '/api/records/labels',
      { schema: sumsSchema, onRequest: app.requireAuth },
      async (request) => ({
        items: await summarizeByLabel(pool, authOf(request).user.id, parseFilter(request.query)),
      }),
    );

    app.post<{ Body: CreateBody }>(
      '/api/records',
      { schema: createSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const body = request.body;
        if (!isRealDay(body.occurredOn))
          throw invalid('not_a_day', 'occurredOn must be a real day.');
        const classification = parseClassification(body.category, body.labels);
        const storageId = body.storageId ?? null;
        const unsettledCellId = body.unsettledCellId ?? null;
        try {
          const result = await createRecord(pool, user.id, {
            occurredOn: body.occurredOn,
            amountMinor: body.amountMinor,
            currency: body.currency,
            direction: body.direction,
            note: parseNote(body.note),
            storageId,
            saving: parseSaving(body.saving),
            unsettledCellId,
            counted: body.counted ?? true,
            cameBack: body.cameBack ?? false,
            ...classification,
          });
          if (result.kind === 'storage_needs_direction') throw storageNeedsDirection();
          if (result.kind === 'refused') throw savingRefused(result.why);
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
          throw referenceError(error);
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
        const { category, labels, counted, cameBack } = request.body;
        const correction = parseCorrection(request.body);
        const change = {
          ...parseClassification(category, labels),
          ...(counted === undefined ? {} : { counted }),
          ...(cameBack === undefined ? {} : { cameBack }),
          ...(correction === null ? {} : { correction }),
        };
        const result = await changeRecord(pool, user.id, id, change).catch((error: unknown) => {
          throw referenceError(error);
        });
        if (result.kind === 'refused') throw changeRefused(result.why);
        request.log.info(
          { userId: user.id, recordId: id },
          correction === null ? 'record classified' : 'record corrected',
        );
        return result.record;
      },
    );

    app.delete<{ Params: { id: string } }>(
      '/api/records/:id',
      { schema: idSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const id = Number(request.params.id);
        const result = await deleteRecord(pool, user.id, id);
        if (result.kind === 'refused') throw changeRefused(result.why);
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
