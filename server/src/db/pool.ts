import pg from 'pg';
import type { PgConfig } from '../config.ts';

export interface PoolLogger {
  error(obj: { readonly err: Error }, msg: string): void;
}

const INT8_OID = 20;
const DATE_OID = 1082;

function parseInt8(text: string): number {
  const value = Number(text);
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`int8 value is past the safe integer range`);
  }
  return value;
}

const types: pg.CustomTypesConfig = {
  getTypeParser: (oid: number, format?: 'text' | 'binary') => {
    if (oid === INT8_OID) return parseInt8;
    if (oid === DATE_OID) return (text: string) => text;
    return pg.types.getTypeParser(oid, format);
  },
};

export function createPool(config: PgConfig, log: PoolLogger): pg.Pool {
  const pool = new pg.Pool({ ...config, types, connectionTimeoutMillis: 5000 });
  pool.on('error', (err) => {
    log.error({ err }, 'idle database client failed');
  });
  // The pool listens only to its idle clients. One that breaks while a request holds it rejects that
  // request's query, and its own event without a listener would stop the process.
  pool.on('connect', (client) => {
    client.on('error', () => undefined);
  });
  return pool;
}
