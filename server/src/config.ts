import { MAX_PASSWORD, MIN_PASSWORD, USERNAME, normalizeUsername } from './auth/credentials.ts';
import { isEmailAddress } from './mail/address.ts';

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

export interface SmtpConfig {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly password: string;
}

/** `keys` names what is missing or wrong, never a value. */
export type MailConfig =
  | {
      readonly ready: true;
      readonly smtp: SmtpConfig;
      readonly from: string;
      readonly appUrl: string;
    }
  | { readonly ready: false; readonly keys: readonly string[] };

export interface Config {
  readonly port: number;
  readonly tlsCertFile: string;
  readonly tlsKeyFile: string;
  readonly staticDir: string | null;
  readonly logLevel: string;
  readonly pg: PgConfig;
  readonly seed: SeedConfig | null;
  readonly mail: MailConfig;
}

type Env = Readonly<Record<string, string | undefined>>;

function required(env: Env, name: string): string {
  const value = env[name];
  if (value === undefined || value === '') {
    throw new ConfigError(`missing required environment variable ${name}`);
  }
  return value;
}

function portNumber(raw: string): number | null {
  const value = Number(raw);
  return /^[0-9]+$/.test(raw) && value >= 1 && value <= 65535 ? value : null;
}

function port(env: Env, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = portNumber(raw);
  if (value === null) {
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

/** `address` or `Name <address>`, on one line. */
function mailFrom(raw: string): string | null {
  const address = /^[^<>\r\n]*<([^<>]+)>$/.exec(raw)?.[1] ?? raw;
  return isEmailAddress(address) ? raw : null;
}

/** The app's address alone, because every link in a mail is built on it. */
function appUrl(raw: string): string | null {
  if (!URL.canParse(raw)) return null;
  const { protocol, origin, href } = new URL(raw);
  return protocol === 'https:' && href === `${origin}/` ? origin : null;
}

/** Unlike the other keys, a missing or a wrong one never stops the start: the app runs without mail. */
function parseMail(env: Env): MailConfig {
  const text = (name: string): string | null => env[name] || null;
  const host = text('SMTP_HOST');
  const smtpPort = portNumber(env['SMTP_PORT'] ?? '');
  const user = text('SMTP_USER');
  const password = text('SMTP_PASSWORD');
  const from = mailFrom(env['MAIL_FROM'] ?? '');
  const url = appUrl(env['APP_URL'] ?? '');
  if (
    host !== null &&
    smtpPort !== null &&
    user !== null &&
    password !== null &&
    from !== null &&
    url !== null
  ) {
    const smtp = Object.freeze({ host, port: smtpPort, user, password });
    return Object.freeze({ ready: true, smtp, from, appUrl: url });
  }
  const values = {
    SMTP_HOST: host,
    SMTP_PORT: smtpPort,
    SMTP_USER: user,
    SMTP_PASSWORD: password,
    MAIL_FROM: from,
    APP_URL: url,
  };
  const keys = Object.entries(values).flatMap(([key, value]) => (value === null ? [key] : []));
  return Object.freeze({ ready: false, keys });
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
    mail: parseMail(env),
  });
}
