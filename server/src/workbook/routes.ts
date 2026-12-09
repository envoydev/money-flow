import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { AppError } from '../http/errors.ts';
import { ID_PATTERN, isRealDay } from '../http/validation.ts';
import {
  CELL_STATUSES,
  type CellStatus,
  findCell,
  listCells,
  periodCheck,
  setDismissed,
} from './repository.ts';

export interface WorkbookPluginOptions {
  readonly pool: pg.Pool;
}

const PAGE_SIZE = 50;
const DAY_PATTERN = '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';

const checkSchema = {
  params: {
    type: 'object',
    additionalProperties: false,
    required: ['start'],
    properties: { start: { type: 'string', pattern: DAY_PATTERN } },
  },
} as const;

const listSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      status: { type: 'string', enum: CELL_STATUSES },
      cursor: { type: 'string', pattern: ID_PATTERN },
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

const dismissSchema = {
  params: idSchema.params,
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['dismissed'],
    properties: { dismissed: { type: 'boolean' } },
  },
} as const;

function noCell(): AppError {
  return new AppError(404, 'not_found', 'No such sheet cell.', 'cell_missing');
}

export const workbookPlugin = fp<WorkbookPluginOptions>(
  async (app, { pool }) => {
    app.get<{ Params: { start: string } }>(
      '/api/periods/:start/check',
      { schema: checkSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        if (!isRealDay(request.params.start)) {
          throw new AppError(400, 'validation_failed', 'start must be a real day.', 'not_a_day');
        }
        return periodCheck(pool, user.id, request.params.start);
      },
    );

    app.get<{ Querystring: { status?: CellStatus; cursor?: string } }>(
      '/api/unsettled',
      { schema: listSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const after = request.query.cursor === undefined ? null : Number(request.query.cursor);
        const rows = await listCells(
          pool,
          user.id,
          request.query.status ?? 'open',
          after,
          PAGE_SIZE + 1,
        );
        const items = rows.slice(0, PAGE_SIZE);
        const last = items.at(-1);
        return { items, nextCursor: rows.length > PAGE_SIZE && last ? String(last.id) : null };
      },
    );

    app.get<{ Params: { id: string } }>(
      '/api/unsettled/:id',
      { schema: idSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const cell = await findCell(pool, user.id, Number(request.params.id));
        if (!cell) throw noCell();
        return cell;
      },
    );

    app.patch<{ Params: { id: string }; Body: { dismissed: boolean } }>(
      '/api/unsettled/:id',
      { schema: dismissSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const cellId = Number(request.params.id);
        const { dismissed } = request.body;
        const result = await setDismissed(pool, user.id, cellId, dismissed);
        if (result.kind === 'missing') throw noCell();
        if (result.kind === 'recorded') {
          throw new AppError(
            409,
            'conflict',
            'A record was made from this cell; delete it first.',
            'cell_has_record',
          );
        }
        request.log.info({ userId: user.id, cellId, dismissed }, 'cell dismissed');
        return result.cell;
      },
    );
  },
  { name: 'workbook', dependencies: ['auth'] },
);
