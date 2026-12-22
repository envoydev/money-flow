import type { FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { AppError } from '../http/errors.ts';
import { parseName } from '../http/validation.ts';
import { addCategory, addLabel, setCategoryIcon, type AddedName } from './names.ts';

export interface NamesPluginOptions {
  readonly pool: pg.Pool;
}

interface NameBody {
  readonly name: string;
}

const nameSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['name'],
    properties: { name: { type: 'string', maxLength: 200 } },
  },
} as const;

const iconSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'icon'],
    properties: {
      name: { type: 'string', maxLength: 200 },
      icon: { type: ['string', 'null'], pattern: '^[a-z-]+$', maxLength: 40 },
    },
  },
} as const;

function answer(reply: FastifyReply, added: AddedName) {
  return reply.code(added.created ? 201 : 200).send({ name: added.name, created: added.created });
}

export const namesPlugin = fp<NamesPluginOptions>(
  async (app, { pool }) => {
    app.post<{ Body: NameBody }>(
      '/api/categories',
      { schema: nameSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const added = await addCategory(pool, user.id, parseName(request.body.name, 'category'));
        if (added.created) {
          request.log.info({ userId: user.id, categoryId: added.id }, 'category created');
        }
        return answer(reply, added);
      },
    );

    app.patch<{ Body: { name: string; icon: string | null } }>(
      '/api/categories',
      { schema: iconSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const { name, icon } = request.body;
        const changed = await setCategoryIcon(pool, user.id, name, icon);
        if (!changed) throw new AppError(404, 'not_found', 'No such category.', 'category_missing');
        request.log.info({ userId: user.id, categoryId: changed.id }, 'category icon changed');
        return { name: changed.name, icon };
      },
    );

    app.post<{ Body: NameBody }>(
      '/api/labels',
      { schema: nameSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const added = await addLabel(pool, user.id, parseName(request.body.name, 'label'));
        if (added.created) {
          request.log.info({ userId: user.id, tagId: added.id }, 'label created');
        }
        return answer(reply, added);
      },
    );
  },
  { name: 'names', dependencies: ['auth'] },
);
