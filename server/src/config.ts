import { MAX_PASSWORD, MIN_PASSWORD, USERNAME, normalizeUsername } from './auth/credentials.ts';

export class ConfigError extends Error {
  override name = 'ConfigError';
}

export interface PgConfig {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
}

export interface SeedConfig {
  readonly username: string;
  readonly password: string;
  readonly dir: string;
}

export interface Config {
  readonly port: number;
  readonly tlsCertFile: string;
  readonly tlsKeyFile: string;
  readonly staticDir: string | null;
  readonly logLevel: string;
  readonly pg: PgConfig;
  readonly seed: SeedConfig | null;
}

type Env = Readonly<Record<string, string | undefined>>;

function required(env: Env, name: string): string {
  const value = env[name];
  if (value === undefined || value === '') {
    throw new ConfigError(`missing required environment variable ${name}`);
  }
  return value;
}

function port(env: Env, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!/^[0-9]+$/.test(raw) || value < 1 || value > 65535) {
    throw new ConfigError(`environment variable ${name} must be a port number`);
  }
  return value;
}

export function parsePgConfig(env: Env): PgConfig {
  return Object.freeze({
    host: required(env, 'PGHOST'),
    port: port(env, 'PGPORT', 5432),
    database: required(env, 'PGDATABASE'),
    user: required(env, 'PGUSER'),
    password: required(env, 'PGPASSWORD'),
  });
}

function parseSeed(env: Env): SeedConfig | null {
  if (!env['SEED_USERNAME'] && !env['SEED_PASSWORD']) return null;
  const username = normalizeUsername(required(env, 'SEED_USERNAME'));
  const password = required(env, 'SEED_PASSWORD');
  if (!USERNAME.test(username)) {
    throw new ConfigError('environment variable SEED_USERNAME must be 3-32 of a-z, 0-9, ., _, -');
  }
  if (password.length < MIN_PASSWORD) {
    throw new ConfigError(
      `environment variable SEED_PASSWORD must be at least ${MIN_PASSWORD} characters`,
    );
  }
  if (password.length > MAX_PASSWORD) {
    throw new ConfigError(
      `environment variable SEED_PASSWORD must be at most ${MAX_PASSWORD} characters`,
    );
  }
  return Object.freeze({ username, password, dir: env['SEED_DIR'] || '/seed' });
}

export function parseConfig(env: Env): Config {
  return Object.freeze({
    port: port(env, 'PORT', 8443),
    tlsCertFile: required(env, 'TLS_CERT_FILE'),
    tlsKeyFile: required(env, 'TLS_KEY_FILE'),
    staticDir: env['STATIC_DIR'] || null,
    logLevel: env['LOG_LEVEL'] || 'info',
    pg: parsePgConfig(env),
    seed: parseSeed(env),
  });
}
