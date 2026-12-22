import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type pg from 'pg';
import { pgErrorOf } from '../http/validation.ts';
import { ExtractionError, readExtraction, type Extraction } from '../sheets-import/extraction.ts';
import { importSheets } from '../sheets-import/repository.ts';

export interface SheetsImportDeps {
  readonly pool: pg.Pool;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

const USAGE = 'usage: npm run sheets:import -- <username> <extraction-dir> [--dry-run]';
const DRY_RUN = '--dry-run';
const REPORT = 'import-report.md';

function cell(text: string): string {
  return text.replaceAll('|', '\\|');
}

function reportOf(extraction: Extraction): string {
  return [
    '# Sheets import report',
    '',
    'Written by `npm run sheets:import`. It names cells of the private budget sheets: keep it out of git.',
    '',
    `## Cells with no record (${extraction.skipped.length})`,
    '',
    '| File | Sheet | Range | Seen |',
    '| --- | --- | --- | --- |',
    ...extraction.skipped.map(
      (s) => `| ${cell(s.file)} | ${cell(s.sheet)} | ${cell(s.range)} | ${cell(s.seen)} |`,
    ),
    '',
    `## Files whose totals do not match their records (${extraction.mismatches.length})`,
    '',
    '| File | Failing totals |',
    '| --- | --- |',
    ...extraction.mismatches.map((m) => `| ${cell(m.file)} | ${m.failing.map(cell).join(', ')} |`),
    '',
  ].join('\n');
}

// A PostgreSQL error's detail carries the failing row, which can hold a private label,
// so only its code and constraint name are printed.
function failureLine(error: unknown): string {
  if (error instanceof ExtractionError) return `bad extraction - ${error.message} - nothing loaded`;
  const pgError = pgErrorOf(error);
  if (pgError) {
    const on = pgError.constraint === undefined ? '' : ` on ${pgError.constraint}`;
    return `database error ${pgError.code}${on} - nothing loaded`;
  }
  return 'import failed - nothing loaded';
}

export async function runSheetsImport(
  argv: readonly string[],
  deps: SheetsImportDeps,
): Promise<number> {
  const dryRun = argv.includes(DRY_RUN);
  const [rawUsername, dir, ...rest] = argv.filter((arg) => arg !== DRY_RUN);
  const username = (rawUsername ?? '').trim().toLowerCase();
  if (!username || !dir || rest.length > 0) {
    deps.err(USAGE);
    return 1;
  }

  let extraction: Extraction;
  try {
    extraction = await readExtraction(dir);
    const result = await importSheets(deps.pool, username, extraction, { dryRun });
    if (result.kind === 'no-user') {
      deps.err(`no user ${username} - nothing loaded`);
      return 1;
    }
    if (result.kind === 'claimed') {
      deps.err('these sheets are imported for another user - nothing loaded');
      return 1;
    }
    const { records, balances, flags, ...settled } = result.counts;
    deps.out(
      `records ${records}, balances ${balances}, flags ${flags}, ` +
        `skipped cells ${extraction.skipped.length}, total mismatches ${extraction.mismatches.length} files`,
    );
    deps.out(
      `cells to settle: ${settled.cellsToSettle}, totals failing: ${settled.totalsFailing}, ` +
        `classifications kept: ${settled.classificationsKept}, lost: ${settled.classificationsLost}, ` +
        `paid bills kept: ${settled.paidBillsKept}`,
    );
    if (settled.classificationsLost > 0 || settled.settledCellsGone > 0) {
      deps.err(
        `warning: ${settled.classificationsLost} classifications and ` +
          `${settled.settledCellsGone} settled cells are gone from the sheets`,
      );
    }
    if (settled.paidBillsLost > 0) {
      deps.err(
        `warning: ${settled.paidBillsLost} paid bills lost their mark, ` +
          'because their row changed or left the sheets',
      );
    }
  } catch (error) {
    deps.err(failureLine(error));
    return 1;
  }

  if (dryRun) {
    deps.out('dry run - nothing saved');
    return 0;
  }
  const reportPath = join(dir, REPORT);
  try {
    await writeFile(reportPath, reportOf(extraction), 'utf8');
  } catch {
    deps.err(`loaded, but the report could not be written to ${reportPath}`);
    return 1;
  }
  deps.out(`report written to ${reportPath}`);
  return 0;
}

async function main(): Promise<void> {
  const { ConfigError, parsePgConfig } = await import('../config.ts');
  const { createPool } = await import('../db/pool.ts');
  let config;
  try {
    config = parsePgConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    process.stderr.write(`${error.message} - nothing loaded\n`);
    process.exitCode = 1;
    return;
  }
  const pool = createPool(config, {
    error: (_obj, msg) => process.stderr.write(`${msg}\n`),
  });
  try {
    process.exitCode = await runSheetsImport(process.argv.slice(2), {
      pool,
      out: (line) => process.stdout.write(`${line}\n`),
      err: (line) => process.stderr.write(`${line}\n`),
    });
  } finally {
    await pool.end();
  }
}

if (import.meta.main) {
  await main();
}
