import type { FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { parseName } from '../http/validation.ts';
import { addCategory, addLabel, type AddedName } from './names.ts';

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
