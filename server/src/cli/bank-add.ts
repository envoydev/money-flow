import { readFile } from 'node:fs/promises';
import type pg from 'pg';
import { normalizeUsername } from '../auth/credentials.ts';
import { addBankRows, type BankAddOptions } from '../bank-add/repository.ts';
import { BankFileError, parseBankRows } from '../bank-add/rows.ts';
import { errorLabel } from '../http/logged-error.ts';

export interface BankAddDeps {
  readonly pool: pg.Pool;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

const DRY_RUN = '--dry-run';
const KEEP_BOTH = '--keep-both';
const FLAGS = [DRY_RUN, KEEP_BOTH];
const USAGE =
  'usage: npm run bank:add -- <username> <to-add.json> ' +
  FLAGS.map((flag) => `[${flag}]`).join(' ');

// The detail of a PostgreSQL error holds the refused row, so only its code and constraint are shown.
function failureLine(error: unknown): string {
  if (error instanceof BankFileError) return `bad file - ${error.message} - nothing added`;
  return `adding failed: ${errorLabel(error)} - nothing added`;
}

export async function runBankAdd(argv: readonly string[], deps: BankAddDeps): Promise<number> {
  const options: BankAddOptions = {
    dryRun: argv.includes(DRY_RUN),
    keepBoth: argv.includes(KEEP_BOTH),
  };
  const [rawUsername, file, ...rest] = argv.filter((arg) => !FLAGS.includes(arg));
  const username = normalizeUsername(rawUsername ?? '');
  if (!username || !file || rest.length > 0) {
    deps.err(USAGE);
    return 1;
  }
  try {
    const rows = parseBankRows(await readFile(file, 'utf8'));
    const result = await addBankRows(deps.pool, username, rows, options);
    if (result.kind === 'no-user') {
      deps.err(`no user ${username} - nothing added`);
      return 1;
    }
    deps.out(
      `added ${result.added}, already there ${result.alreadyThere}, ` +
        `may be typed in the app ${result.typedInApp.length}`,
    );
    for (const { position, recordIds } of result.typedInApp) {
      deps.err(
        `row ${position} may be record ${recordIds.join(' or ')}, look at it in the app; ` +
          `${KEEP_BOTH} adds the row too`,
      );
    }
    if (options.dryRun) deps.out('dry run - nothing saved');
    return 0;
  } catch (error) {
    deps.err(failureLine(error));
    return 1;
  }
}

async function main(): Promise<void> {
  const { ConfigError, parsePgConfig } = await import('../config.ts');
  const { createPool } = await import('../db/pool.ts');
  let config;
  try {
    config = parsePgConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    process.stderr.write(`${error.message} - nothing added\n`);
    process.exitCode = 1;
    return;
  }
  const pool = createPool(config, {
    error: ({ err }, msg) => process.stderr.write(`${msg}: ${errorLabel(err)}\n`),
  });
  try {
    process.exitCode = await runBankAdd(process.argv.slice(2), {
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
