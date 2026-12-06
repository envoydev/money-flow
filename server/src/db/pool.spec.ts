import { afterAll, describe, expect, it } from 'vitest';
import { parsePgConfig } from '../config.ts';
import { createPool } from './pool.ts';

const errors: unknown[] = [];
const pool = createPool(parsePgConfig(process.env), { error: (obj) => errors.push(obj) });

afterAll(async () => {
  await pool.end();
});

describe('createPool type parsers', () => {
  it('returns int8 as a number and date as the YYYY-MM-DD text', async () => {
    const { rows } = await pool.query<{ big: number; day: string }>(
      "SELECT 9007199254740991::int8 AS big, '2026-02-28'::date AS day",
    );
    expect(rows[0]).toEqual({ big: 9007199254740991, day: '2026-02-28' });
  });

  it('throws for an int8 past Number.MAX_SAFE_INTEGER', async () => {
    await expect(pool.query('SELECT 9007199254740992::int8 AS big')).rejects.toThrow(
      /safe integer/,
    );
  });

  it('keeps a NULL date as null', async () => {
    const { rows } = await pool.query<{ day: string | null }>('SELECT NULL::date AS day');
    expect(rows[0]?.day).toBeNull();
  });
});
