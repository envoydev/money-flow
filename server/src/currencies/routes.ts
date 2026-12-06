import fp from 'fastify-plugin';
import type pg from 'pg';

export interface CurrenciesPluginOptions {
  readonly pool: pg.Pool;
}

interface Currency {
  readonly code: string;
  readonly exponent: number;
}

export const currenciesPlugin = fp<CurrenciesPluginOptions>(
  async (app, { pool }) => {
    app.get('/api/currencies', { onRequest: app.requireAuth }, async () => {
      const { rows } = await pool.query<Currency>(
        'SELECT code, exponent FROM currencies ORDER BY code LIMIT 1000',
      );
      return { items: rows };
    });
  },
  { name: 'currencies', dependencies: ['auth'] },
);
