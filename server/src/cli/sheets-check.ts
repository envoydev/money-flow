import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type pg from 'pg';
import { normalizeUsername } from '../auth/credentials.ts';
import { rollback } from '../db/transaction.ts';
import { errorLabel } from '../http/logged-error.ts';
import { pgErrorOf } from '../http/validation.ts';
import {
  compareImport,
  RECORD_FIELDS,
  readExponents,
  readImported,
  type CheckReport,
  type GroupDifference,
} from '../sheets-import/check.ts';
import {
  ExtractionError,
  readExtraction,
  type ExtractedRecord,
} from '../sheets-import/extraction.ts';

export interface SheetsCheckDeps {
  readonly pool: pg.Pool;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

const USAGE = 'usage: npm run sheets:check -- <username> <extraction-dir>';
const REPORT = 'migration-check.md';

function cell(text: string | null): string {
  return (text ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function where(record: ExtractedRecord): string {
  const { file, sheet, range, item } = record.source;
  return `${cell(file)} | ${cell(sheet)} | ${cell(range)} | ${item === 0 ? '' : String(item)}`;
}

function recordRows(records: readonly ExtractedRecord[]): string[] {
  return [
    '| File | Sheet | Range | Item | Category | Text |',
    '| --- | --- | --- | --- | --- | --- |',
    ...records.map((r) => `| ${where(r)} | ${cell(r.category)} | ${cell(r.label)} |`),
  ];
}

function groupRows(groups: readonly GroupDifference[]): string[] {
  return [
    '| Name | Direction | Currency | Expected count, sum | Found count, sum |',
    '| --- | --- | --- | --- | --- |',
    ...groups.map(
      (g) =>
        `| ${cell(g.name)} | ${g.direction} | ${g.currency} | ` +
        `${g.expected.count}, ${g.expected.sumMinor} | ${g.found.count}, ${g.found.sumMinor} |`,
    ),
  ];
}

function reportOf(report: CheckReport, records: readonly ExtractedRecord[]): string {
  const recordById = new Map(records.map((r) => [r.id, r]));
  return [
    '# Migration check report',
    '',
    'Written by `npm run sheets:check`. It names cells and labels of the private budget sheets: keep it out of git.',
    'Sums are in minor units (cents).',
    '',
    `## Differences (${report.differences.length})`,
    '',
    '| Kind | Extract id | Field | File | Sheet | Range | Item | Text |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...report.differences.map((d) => {
      const record = recordById.get(d.extractId);
      const place = record ? `${where(record)} | ${cell(record.label)}` : ' |  |  |  | ';
      return `| ${d.kind} | ${d.extractId} | ${d.field} | ${place} |`;
    }),
    '',
    `## Category totals that differ (${report.categoryTotals.differing.length})`,
    '',
    ...groupRows(report.categoryTotals.differing),
    '',
    `## Label totals that differ (${report.tagTotals.differing.length})`,
    '',
    ...groupRows(report.tagTotals.differing),
    '',
    `## Daily and mandatory records with no label (${report.missingLabels.length})`,
    '',
    ...recordRows(report.missingLabels),
    '',
    `## Many-item rows kept whole - their items do not add up (${report.keptWhole.length})`,
    '',
    ...recordRows(report.keptWhole),
    '',
    `## Labels with no record (${report.tagsWithNoRecord.length})`,
    '',
    ...report.tagsWithNoRecord.map((name) => `- ${cell(name)}`),
    '',
  ].join('\n');
}

function summaryOf(report: CheckReport): string[] {
  const tally = (name: string, t: CheckReport['records']) =>
    `${name}: expected ${t.expected}, in database ${t.found}, matching ${t.matching}`;
  const count = (field: string) => report.differences.filter((d) => d.field === field).length;
  const fields = [...RECORD_FIELDS, 'kind', 'missing in database', 'only in database'];
  return [
    tally('records', report.records),
    tally('balances', report.balances),
    tally('flags', report.flags),
    `differences: ${report.differences.length} (${fields.map((f) => `${f} ${count(f)}`).join(', ')})`,
    `category totals: ${report.categoryTotals.groups} groups, ${report.categoryTotals.differing.length} differ`,
    `label totals: ${report.tagTotals.groups} groups, ${report.tagTotals.differing.length} differ`,
    `missing labels: ${report.missingLabels.length} daily or mandatory records with no label`,
    `kept whole: ${report.keptWhole.length} many-item rows`,
    `labels with no record: ${report.tagsWithNoRecord.length}`,
    `classified by you: ${report.classifiedByYou} records keep the category and labels you set`,
    `paid by you: ${report.paidByYou} bills are paid in the app and still planned in a sheet`,
  ];
}

// A PostgreSQL error's detail carries the failing row, which can hold a private label,
// so only its code and constraint name are printed.
function failureLine(error: unknown): string {
  if (error instanceof ExtractionError)
    return `bad extraction - ${error.message} - nothing checked`;
  if (pgErrorOf(error)) return `${errorLabel(error)} - nothing checked`;
  return `check failed: ${errorLabel(error)} - nothing checked`;
}

async function readReport(
  pool: pg.Pool,
  username: string,
  dir: string,
): Promise<{ report: CheckReport; records: readonly ExtractedRecord[] } | null> {
  const extraction = await readExtraction(dir);
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const { rows } = await client.query<{ id: number }>(
      'SELECT id FROM users WHERE username = $1',
      [username],
    );
    const userId = rows[0]?.id;
    if (userId === undefined) {
      await client.query('ROLLBACK');
      return null;
    }
    const exponents = await readExponents(client);
    const imported = await readImported(client, userId);
    await client.query('COMMIT');
    return { report: compareImport(extraction, imported, exponents), records: extraction.records };
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}

export async function runSheetsCheck(
  argv: readonly string[],
  deps: SheetsCheckDeps,
): Promise<number> {
  const [rawUsername, dir, ...rest] = argv;
  const username = normalizeUsername(rawUsername ?? '');
  if (!username || !dir || rest.length > 0) {
    deps.err(USAGE);
    return 1;
  }

  let checked;
  try {
    checked = await readReport(deps.pool, username, dir);
  } catch (error) {
    deps.err(failureLine(error));
    return 1;
  }
  if (checked === null) {
    deps.err(`no user ${username} - nothing checked`);
    return 1;
  }
  const { report, records } = checked;
  for (const line of summaryOf(report)) deps.out(line);

  const reportPath = join(dir, REPORT);
  try {
    await writeFile(reportPath, reportOf(report, records), 'utf8');
  } catch (error) {
    deps.err(`checked, but the report could not be written to ${reportPath}: ${errorLabel(error)}`);
    return 1;
  }
  deps.out(`report written to ${reportPath}`);
  deps.out(
    report.passed ? 'result: the database matches the extraction' : 'result: differences found',
  );
  return report.passed ? 0 : 1;
}

async function main(): Promise<void> {
  const { ConfigError, parsePgConfig } = await import('../config.ts');
  const { createPool } = await import('../db/pool.ts');
  let config;
  try {
    config = parsePgConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    process.stderr.write(`${error.message} - nothing checked\n`);
    process.exitCode = 1;
    return;
  }
  const pool = createPool(config, {
    error: ({ err }, msg) => process.stderr.write(`${msg}: ${errorLabel(err)}\n`),
  });
  try {
    process.exitCode = await runSheetsCheck(process.argv.slice(2), {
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
