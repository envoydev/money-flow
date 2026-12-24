import type pg from 'pg';
import type { BankRecord, CellRecord, UnreadCell } from './doubles.ts';
import type { MarkedRecord, SheetRecord } from './marks.ts';

export interface LastImport {
  readonly records: readonly SheetRecord[];
  /** The records that the user classified, paid, paid from a saving or gave an account, one row each. */
  readonly marked: readonly MarkedRecord[];
  readonly unread: readonly UnreadCell[];
  /** The records that the user added for an unread cell. */
  readonly added: readonly CellRecord[];
  readonly fromBank: readonly BankRecord[];
}

/** Reads what the user's last import left, before the next one replaces it. */
export async function readLastImport(client: pg.ClientBase, userId: number): Promise<LastImport> {
  const { rows } = await client.query<MarkedRecord & { readonly isMarked: boolean }>(
    `SELECT r.id AS "recordId", c.extract_id AS "extractId", f.path AS file, c.sheet,
            c.cell_range AS range, r.occurred_on AS day,
            r.period_start AS "periodStart", r.period_end AS "periodEnd", r.amount_minor AS "amountMinor",
            r.currency, r.label AS text,
            CASE WHEN r.paid_on IS NULL THEN r.direction ELSE 'planned' END AS direction,
            r.user_classified_at IS NOT NULL OR r.paid_on IS NOT NULL
              OR (r.saving_id IS NOT NULL AND r.saving_id IS DISTINCT FROM r.category_id)
              OR coalesce(r.storage_basis IN ('chosen', 'cleared'), false) AS "isMarked"
     FROM records AS r
     JOIN source_cells AS c ON c.id = r.source_cell_id
     JOIN source_files AS f ON f.id = c.source_file_id
     WHERE r.user_id = $1
     ORDER BY r.id`,
    [userId],
  );
  const { rows: unread } = await client.query<UnreadCell>(
    `SELECT file, sheet, cell_range AS range, seen FROM unsettled_cells WHERE user_id = $1`,
    [userId],
  );
  const { rows: added } = await client.query<CellRecord>(
    `SELECT r.id AS "recordId", u.file, u.sheet, u.cell_range AS range, u.seen,
            r.amount_minor AS "amountMinor", r.currency
     FROM records AS r
     JOIN unsettled_cells AS u ON u.id = r.unsettled_cell_id AND u.user_id = r.user_id
     WHERE r.user_id = $1
     ORDER BY r.id`,
    [userId],
  );
  const { rows: fromBank } = await client.query<BankRecord>(
    `SELECT id AS "recordId", occurred_on AS day, amount_minor AS "amountMinor", currency, direction
     FROM records
     WHERE user_id = $1 AND bank_ref IS NOT NULL AND occurred_on IS NOT NULL
     ORDER BY id`,
    [userId],
  );
  return { records: rows, marked: rows.filter((row) => row.isMarked), unread, added, fromBank };
}
