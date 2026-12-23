import type pg from 'pg';
import { checkLoaded, type CheckReport } from './check.ts';
import type { Extraction } from './extraction.ts';
import { type ImportCounts, type ImportResult, importSheets } from './repository.ts';

export interface CheckedImportOptions {
  readonly dryRun: boolean;
  readonly acceptLost: boolean;
  readonly keepBoth: boolean;
}

export type CheckedImportResult =
  | Exclude<ImportResult, { readonly kind: 'refused' }>
  | { readonly kind: 'stopped'; readonly counts: ImportCounts; readonly report: CheckReport };

/**
 * Imports the sheets and saves only what passes: the loaded rows equal the extraction, no mark is
 * lost and no purchase may count twice. The options open the last two, never the first.
 */
export async function importChecked(
  pool: pg.Pool,
  username: string,
  extraction: Extraction,
  { dryRun, acceptLost, keepBoth }: CheckedImportOptions,
): Promise<CheckedImportResult> {
  let report = undefined as CheckReport | undefined;
  const result = await importSheets(pool, username, extraction, {
    dryRun,
    review: async (client, userId, counts) => {
      report = await checkLoaded(client, userId, extraction);
      return (
        report.passed &&
        (acceptLost || counts.lostMarks.length === 0) &&
        (keepBoth || counts.doubled.length === 0)
      );
    },
  });
  if (result.kind !== 'refused') return result;
  if (!report) throw new Error('the import was refused with no check report');
  return { kind: 'stopped', counts: result.counts, report };
}
