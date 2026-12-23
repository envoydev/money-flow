import { readFile } from 'node:fs/promises';
import type pg from 'pg';
import { normalizeUsername } from '../auth/credentials.ts';
import { errorLabel } from '../http/logged-error.ts';
import { translateTexts } from '../translations/repository.ts';
import { parseTexts, TextsFileError } from '../translations/rows.ts';

export interface TextsTranslateDeps {
  readonly pool: pg.Pool;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

const DRY_RUN = '--dry-run';
const USAGE = `usage: npm run texts:translate -- <username> <texts.json> [${DRY_RUN}]`;

// The detail of a PostgreSQL error holds the refused text, so only its code and constraint are shown.
function failureLine(error: unknown): string {
  if (error instanceof TextsFileError) return `bad file - ${error.message} - nothing saved`;
  return `translating failed: ${errorLabel(error)} - nothing saved`;
}

export async function runTextsTranslate(
  argv: readonly string[],
  deps: TextsTranslateDeps,
): Promise<number> {
  const dryRun = argv.includes(DRY_RUN);
  const [rawUsername, file, ...rest] = argv.filter((arg) => arg !== DRY_RUN);
  const username = normalizeUsername(rawUsername ?? '');
  if (!username || !file || rest.length > 0) {
    deps.err(USAGE);
    return 1;
  }
  try {
    const texts = parseTexts(await readFile(file, 'utf8'));
    const result = await translateTexts(deps.pool, username, texts, { dryRun });
    if (result.kind === 'no-user') {
      deps.err(`no user ${username} - nothing saved`);
      return 1;
    }
    const { added, changed, same } = result.saved;
    deps.out(`added ${added}, changed ${changed}, same ${same}`);
    deps.out(`no translation yet: ${result.untranslated} texts`);
    if (dryRun) deps.out('dry run - nothing saved');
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
    process.stderr.write(`${error.message} - nothing saved\n`);
    process.exitCode = 1;
    return;
  }
  const pool = createPool(config, {
    error: ({ err }, msg) => process.stderr.write(`${msg}: ${errorLabel(err)}\n`),
  });
  try {
    process.exitCode = await runTextsTranslate(process.argv.slice(2), {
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
