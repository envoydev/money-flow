import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { AppError } from '../http/errors.ts';
import {
  DAY_PATTERN,
  FOREIGN_KEY_VIOLATION,
  ID_PATTERN,
  MAX_AMOUNT,
  pgErrorOf,
  realDay,
} from '../http/validation.ts';
import { parseSaving, savingRefused, savingSchema } from '../records/saving.ts';
import { type Bill, listBills, payBill, type PaymentResult, undoPayment } from './repository.ts';

export interface BillsPluginOptions {
  readonly pool: pg.Pool;
}

interface BillsQuery {
  readonly period: string;
  readonly today: string;
}

interface PayBody {
  readonly paidOn: string;
  readonly storageId?: number;
  readonly saving?: string | null;
}

const listSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    required: ['period', 'today'],
    properties: {
      period: { type: 'string', pattern: DAY_PATTERN },
      today: { type: 'string', pattern: DAY_PATTERN },
    },
  },
} as const;

const idParams = {
  type: 'object',
  additionalProperties: false,
  required: ['id'],
  properties: { id: { type: 'string', pattern: ID_PATTERN } },
} as const;

const paySchema = {
  params: idParams,
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['paidOn'],
    properties: {
      paidOn: { type: 'string', pattern: DAY_PATTERN },
      storageId: { type: 'integer', minimum: 1, maximum: MAX_AMOUNT },
      saving: savingSchema,
    },
  },
} as const;

const undoSchema = {
  params: idParams,
  querystring: {
    type: 'object',
    additionalProperties: false,
    required: ['today'],
    properties: { today: { type: 'string', pattern: DAY_PATTERN } },
  },
} as const;

function billOf(result: PaymentResult): Bill {
  switch (result.kind) {
    case 'done':
      return result.bill;
    case 'missing':
      throw new AppError(404, 'not_found', 'No such record.', 'record_missing');
    case 'not_planned':
      throw new AppError(409, 'conflict', 'This record was never planned.', 'bill_not_planned');
    case 'refused':
      throw savingRefused(result.why);
  }
}

export const billsPlugin = fp<BillsPluginOptions>(
  async (app, { pool }) => {
    app.get<{ Querystring: BillsQuery }>(
      '/api/bills',
      { schema: listSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const period = realDay(request.query.period, 'period');
        const today = realDay(request.query.today, 'today');
        return { items: await listBills(pool, user.id, period, today) };
      },
    );

    app.put<{ Params: { id: string }; Body: PayBody }>(
      '/api/bills/:id/paid',
      { schema: paySchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const id = Number(request.params.id);
        const payment = {
          paidOn: realDay(request.body.paidOn, 'paidOn'),
          storageId: request.body.storageId ?? null,
          saving: parseSaving(request.body.saving),
        };
        const result = await payBill(pool, user.id, id, payment).catch((error: unknown) => {
          if (pgErrorOf(error)?.code !== FOREIGN_KEY_VIOLATION) throw error;
          throw new AppError(
            400,
            'validation_failed',
            'Unknown storage.',
            'storage_unknown',
            undefined,
            error,
          );
        });
        const bill = billOf(result);
        request.log.info({ userId: user.id, recordId: id }, 'bill paid');
        return bill;
      },
    );

    app.delete<{ Params: { id: string }; Querystring: { today: string } }>(
      '/api/bills/:id/paid',
      { schema: undoSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const id = Number(request.params.id);
        const today = realDay(request.query.today, 'today');
        const bill = billOf(await undoPayment(pool, user.id, id, today));
        request.log.info({ userId: user.id, recordId: id }, 'bill payment undone');
        return bill;
      },
    );
  },
  { name: 'bills', dependencies: ['auth'] },
);
