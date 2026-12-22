import { readFile, writeFile } from 'node:fs/promises';
import type pg from 'pg';
import { differingParts, fingerprint, type Fingerprint } from '../data-fingerprint/fingerprint.ts';
import { errorLabel } from '../http/logged-error.ts';

export interface DataFingerprintDeps {
  readonly pool: pg.Pool;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

const USAGE = 'usage: npm run data:fingerprint -- [--save <file> | --compare <file>]';

class SavedFileError extends Error {}

function isFingerprint(value: unknown): value is Fingerprint {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0 &&
    Object.values(value).every((part) => typeof part === 'string')
  );
}

async function readSaved(file: string): Promise<Fingerprint> {
  let saved: unknown;
  try {
    saved = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    throw new SavedFileError('the saved fingerprint could not be read', { cause: error });
  }
  if (!isFingerprint(saved)) throw new SavedFileError('the saved file holds no fingerprint');
  return saved;
}

function isFileThere(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'EEXIST';
}

// A PostgreSQL error's detail can carry a row, so only its code and constraint name are printed.
function failureLine(error: unknown): string {
  if (isFileThere(error)) return 'the file exists already - nothing saved';
  if (error instanceof SavedFileError) {
    const cause = error.cause === undefined ? '' : ` (${errorLabel(error.cause)})`;
    return `${error.message}${cause} - nothing compared`;
  }
  return `fingerprint failed: ${errorLabel(error)} - nothing compared`;
}

export async function runDataFingerprint(
  argv: readonly string[],
  deps: DataFingerprintDeps,
): Promise<number> {
  const [mode, file, ...rest] = argv;
  const known = mode === undefined || mode === '--save' || mode === '--compare';
  if (!known || rest.length > 0 || (mode !== undefined && !file)) {
    deps.err(USAGE);
    return 1;
  }
  try {
    const saved = mode === '--compare' && file ? await readSaved(file) : null;
    const now = await fingerprint(deps.pool);
    for (const [name, value] of Object.entries(now)) deps.out(`${name}: ${value}`);
    if (mode === '--save' && file) {
      await writeFile(file, `${JSON.stringify(now, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx',
      });
      deps.out('saved');
    }
    if (saved === null) return 0;
    const differing = differingParts(saved, now);
    for (const name of differing) deps.out(`differs: ${name}`);
    deps.out(`${differing.length} differences`);
    return differing.length === 0 ? 0 : 1;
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
    process.stderr.write(`${error.message} - nothing compared\n`);
    process.exitCode = 1;
    return;
  }
  const pool = createPool(config, {
    error: ({ err }, msg) => process.stderr.write(`${msg}: ${errorLabel(err)}\n`),
  });
  try {
    process.exitCode = await runDataFingerprint(process.argv.slice(2), {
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
