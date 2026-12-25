import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type pg from 'pg';
import { normalizeUsername } from '../auth/credentials.ts';
import { errorLabel } from '../http/logged-error.ts';
import { pgErrorOf } from '../http/validation.ts';
import { failureSummary } from '../sheets-import/check.ts';
import {
  type CheckedImportOptions,
  type CheckedImportResult,
  importChecked,
} from '../sheets-import/checked-import.ts';
import { ExtractionError, readExtraction, type Extraction } from '../sheets-import/extraction.ts';
import type { ImportCounts } from '../sheets-import/repository.ts';

export interface SheetsImportDeps {
  readonly pool: pg.Pool;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

const DRY_RUN = '--dry-run';
const ACCEPT_LOST = '--accept-lost';
const KEEP_BOTH = '--keep-both';
const FLAGS = [DRY_RUN, ACCEPT_LOST, KEEP_BOTH];
const USAGE =
  'usage: npm run sheets:import -- <username> <extraction-dir> ' +
  FLAGS.map((flag) => `[${flag}]`).join(' ');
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
  if (pgErrorOf(error)) return `${errorLabel(error)} - nothing loaded`;
  return `import failed: ${errorLabel(error)} - nothing loaded`;
}

function accountLines(
  { paidFrom, accountsMatchedByName, bankBalances }: ImportCounts,
  extraction: Extraction,
): string[] {
  if (extraction.paidFrom === null) return ['paid-from.json is missing, no account is given'];
  const { bank, guess, chosen, saving, none } = paidFrom;
  const lines = [
    `paid from: bank ${bank}, probably ${guess}, chosen by you ${chosen}, saving ${saving}, ` +
      `no account ${none}`,
    `balances from the banks: ${bankBalances.set} set, ${bankBalances.kept} kept`,
  ];
  if (accountsMatchedByName > 0) lines.push(`accounts matched by name: ${accountsMatchedByName}`);
  return lines;
}

function countLines(counts: ImportCounts, extraction: Extraction): string[] {
  return [
    `records ${counts.records}, balances ${counts.balances}, flags ${counts.flags}, ` +
      `skipped cells ${extraction.skipped.length}, total mismatches ${extraction.mismatches.length} files`,
    `cells to settle: ${counts.cellsToSettle}, totals failing: ${counts.totalsFailing}, ` +
      `classifications kept: ${counts.classificationsKept}, lost: ${counts.classificationsLost}, ` +
      `paid bills kept: ${counts.paidBillsKept}`,
    `marks moved: ${counts.marksMoved}, lost: ${counts.lostMarks.length}, ` +
      `bills paid in the sheet: ${counts.billsPaidInSheet.length}`,
    `texts translated by known words ${counts.textsTranslated}, ` +
      `no translation yet ${counts.textsUntranslated}`,
    ...accountLines(counts, extraction),
  ];
}

/** Names records by the id that opens them in the app: the new one only after a saved load. */
function warningLines(counts: ImportCounts, saved: boolean): string[] {
  const lines: string[] = [];
  if (counts.settledCellsGone > 0) {
    lines.push(`warning: ${counts.settledCellsGone} settled cells are gone from the sheets`);
  }
  if (counts.settledCellsReopened > 0) {
    lines.push(
      `warning: ${counts.settledCellsReopened} settled cells are open again, look at them in Settings`,
    );
  }
  if (counts.billsPaidInSheet.length > 0) {
    const ids = counts.billsPaidInSheet.map((bill) => (saved ? bill.is : bill.was));
    lines.push(
      `warning: ${ids.length} bills are paid in the sheet, your account and day are dropped: ` +
        ids.join(', '),
    );
  }
  if (saved && counts.lostMarks.length > 0) {
    lines.push(`warning: ${counts.lostMarks.length} records lost their marks`);
  }
  return lines;
}

function stopLines(
  { counts, report }: Extract<CheckedImportResult, { readonly kind: 'stopped' }>,
  { acceptLost, keepBoth }: CheckedImportOptions,
): string[] {
  const lines: string[] = [];
  if (!report.passed) lines.push(`stopped: ${failureSummary(report)}`);
  if (counts.lostMarks.length > 0 && !acceptLost) {
    lines.push(
      `stopped: ${counts.lostMarks.length} records would lose their marks: ` +
        `${counts.lostMarks.join(', ')} - look at them, then load with ${ACCEPT_LOST}`,
    );
  }
  if (counts.doubled.length > 0 && !keepBoth) {
    const pairs = counts.doubled.map(({ recordId, range }) => `${recordId} (cell ${range})`);
    lines.push(
      `stopped: ${pairs.length} records you added may count twice: ${pairs.join(', ')} - ` +
        'if it is the same purchase, delete the record you added and load again; ' +
        `${KEEP_BOTH} keeps both`,
    );
  }
  return [...lines, 'nothing saved'];
}

export async function runSheetsImport(
  argv: readonly string[],
  deps: SheetsImportDeps,
): Promise<number> {
  const options: CheckedImportOptions = {
    dryRun: argv.includes(DRY_RUN),
    acceptLost: argv.includes(ACCEPT_LOST),
    keepBoth: argv.includes(KEEP_BOTH),
  };
  const [rawUsername, dir, ...rest] = argv.filter((arg) => !FLAGS.includes(arg));
  const username = normalizeUsername(rawUsername ?? '');
  if (!username || !dir || rest.length > 0) {
    deps.err(USAGE);
    return 1;
  }

  let extraction: Extraction;
  try {
    extraction = await readExtraction(dir);
    const result = await importChecked(deps.pool, username, extraction, options);
    if (result.kind === 'no-user') {
      deps.err(`no user ${username} - nothing loaded`);
      return 1;
    }
    if (result.kind === 'claimed') {
      deps.err('these sheets are imported for another user - nothing loaded');
      return 1;
    }
    const saved = result.kind === 'loaded' && !options.dryRun;
    countLines(result.counts, extraction).forEach(deps.out);
    warningLines(result.counts, saved).forEach(deps.err);
    if (result.kind === 'stopped') {
      stopLines(result, options).forEach(deps.err);
      return 1;
    }
  } catch (error) {
    deps.err(failureLine(error));
    return 1;
  }

  if (options.dryRun) {
    deps.out('dry run - nothing saved');
    return 0;
  }
  const reportPath = join(dir, REPORT);
  try {
    await writeFile(reportPath, reportOf(extraction), 'utf8');
  } catch (error) {
    deps.err(`loaded, but the report could not be written to ${reportPath}: ${errorLabel(error)}`);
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
    error: ({ err }, msg) => process.stderr.write(`${msg}: ${errorLabel(err)}\n`),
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
