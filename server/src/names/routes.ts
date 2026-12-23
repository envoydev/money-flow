import type { FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import type pg from 'pg';
import { authOf } from '../auth/guard.ts';
import { AppError } from '../http/errors.ts';
import { addCategory, addLabel, changeCategory, setLabelNameUk, type AddedName } from './names.ts';
import { parseName, parseNameUk } from './parse-name.ts';

export interface NamesPluginOptions {
  readonly pool: pg.Pool;
}

interface NameBody {
  readonly name: string;
  readonly nameUk?: string | null;
}

interface CategoryChangeBody extends NameBody {
  readonly icon?: string | null;
}

interface LabelChangeBody extends NameBody {
  readonly nameUk: string | null;
}

const NAME = { type: 'string', maxLength: 200 } as const;
const NAME_UK = { type: ['string', 'null'], maxLength: 200 } as const;

const nameSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['name'],
    properties: { name: NAME, nameUk: NAME_UK },
  },
} as const;

const categoryChangeSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['name'],
    minProperties: 2,
    properties: {
      name: NAME,
      icon: { type: ['string', 'null'], pattern: '^[a-z-]+$', maxLength: 40 },
      nameUk: NAME_UK,
    },
  },
} as const;

const labelChangeSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'nameUk'],
    properties: { name: NAME, nameUk: NAME_UK },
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
        const added = await addCategory(
          pool,
          user.id,
          parseName(request.body.name, 'category'),
          parseNameUk(request.body.nameUk),
        );
        if (added.created) {
          request.log.info({ userId: user.id, categoryId: added.id }, 'category created');
        }
        return answer(reply, added);
      },
    );

    app.patch<{ Body: CategoryChangeBody }>(
      '/api/categories',
      { schema: categoryChangeSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const { name, icon, nameUk } = request.body;
        const changed = await changeCategory(pool, user.id, name, {
          icon,
          nameUk: nameUk === undefined ? undefined : parseNameUk(nameUk),
        });
        if (!changed) throw new AppError(404, 'not_found', 'No such category.', 'category_missing');
        const ids = { userId: user.id, categoryId: changed.id };
        if (icon !== undefined) request.log.info(ids, 'category icon changed');
        if (nameUk !== undefined) request.log.info(ids, 'category Ukrainian name changed');
        return { name: changed.name, icon: changed.icon, nameUk: changed.nameUk };
      },
    );

    app.post<{ Body: NameBody }>(
      '/api/labels',
      { schema: nameSchema, onRequest: app.requireAuth },
      async (request, reply) => {
        const { user } = authOf(request);
        const added = await addLabel(
          pool,
          user.id,
          parseName(request.body.name, 'label'),
          parseNameUk(request.body.nameUk),
        );
        if (added.created) {
          request.log.info({ userId: user.id, tagId: added.id }, 'label created');
        }
        return answer(reply, added);
      },
    );

    app.patch<{ Body: LabelChangeBody }>(
      '/api/labels',
      { schema: labelChangeSchema, onRequest: app.requireAuth },
      async (request) => {
        const { user } = authOf(request);
        const nameUk = parseNameUk(request.body.nameUk);
        const changed = await setLabelNameUk(pool, user.id, request.body.name, nameUk);
        if (!changed) throw new AppError(404, 'not_found', 'No such label.', 'label_missing');
        request.log.info({ userId: user.id, tagId: changed.id }, 'label Ukrainian name changed');
        return { name: changed.name, nameUk };
      },
    );
  },
  { name: 'names', dependencies: ['auth'] },
);
