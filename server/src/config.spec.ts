import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { assertTestDatabase, loadTestEnv, testEnvFile } from '../test/global-setup.ts';
import { ConfigError, parseConfig } from './config.ts';

const BASE = {
  PGHOST: 'db',
  PGDATABASE: 'money_flow',
  PGUSER: 'money_flow',
  PGPASSWORD: 'secret-value',
  TLS_CERT_FILE: '/run/secrets/tls_cert',
  TLS_KEY_FILE: '/run/secrets/tls_key',
};

describe('parseConfig', () => {
  it('applies the defaults for the optional vars', () => {
    const config = parseConfig(BASE);
    expect(config.port).toBe(8443);
    expect(config.pg.port).toBe(5432);
    expect(config.staticDir).toBeNull();
    expect(config.logLevel).toBe('info');
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('throws naming a missing TLS_CERT_FILE, never a value', () => {
    const { TLS_CERT_FILE: _omitted, ...env } = BASE;
    expect(() => parseConfig(env)).toThrow(ConfigError);
    expect(() => parseConfig(env)).toThrow(/TLS_CERT_FILE/);
    expect(() => parseConfig({ ...env, PGPASSWORD: 'secret-value' })).not.toThrow(/secret-value/);
  });

  it('throws for a PORT that is not a number', () => {
    expect(() => parseConfig({ ...BASE, PORT: 'abc' })).toThrow(/PORT/);
  });

  it('reads PORT, PGPORT, STATIC_DIR and LOG_LEVEL when set', () => {
    const config = parseConfig({
      ...BASE,
      PORT: '9443',
      PGPORT: '5433',
      STATIC_DIR: '/app/browser',
      LOG_LEVEL: 'warn',
    });
    expect(config.port).toBe(9443);
    expect(config.pg.port).toBe(5433);
    expect(config.staticDir).toBe('/app/browser');
    expect(config.logLevel).toBe('warn');
  });
});

describe('parseConfig seed', () => {
  const PASSWORD = 'zz-seed-password-24-chars';

  it('has no seed when neither SEED_USERNAME nor SEED_PASSWORD is set', () => {
    expect(parseConfig(BASE).seed).toBeNull();
  });

  it('reads the seed user and defaults the folder to /seed', () => {
    const config = parseConfig({ ...BASE, SEED_USERNAME: ' ZZ-Owner ', SEED_PASSWORD: PASSWORD });
    expect(config.seed).toEqual({ username: 'zz-owner', password: PASSWORD, dir: '/seed' });
  });

  it('reads SEED_DIR when set', () => {
    const config = parseConfig({
      ...BASE,
      SEED_USERNAME: 'zz-owner',
      SEED_PASSWORD: PASSWORD,
      SEED_DIR: '/import',
    });
    expect(config.seed?.dir).toBe('/import');
  });

  it('throws naming SEED_PASSWORD when only SEED_USERNAME is set', () => {
    expect(() => parseConfig({ ...BASE, SEED_USERNAME: 'zz-owner' })).toThrow(/SEED_PASSWORD/);
  });

  it('throws naming SEED_USERNAME when only SEED_PASSWORD is set', () => {
    expect(() => parseConfig({ ...BASE, SEED_PASSWORD: PASSWORD })).toThrow(/SEED_USERNAME/);
  });

  it('throws for a short SEED_PASSWORD without printing it', () => {
    const env = { ...BASE, SEED_USERNAME: 'zz-owner', SEED_PASSWORD: 'zz-short-pw' };
    expect(() => parseConfig(env)).toThrow(/SEED_PASSWORD/);
    expect(() => parseConfig(env)).not.toThrow(/zz-short-pw/);
  });

  it('throws for a SEED_PASSWORD that the login would not take', () => {
    const env = { ...BASE, SEED_USERNAME: 'zz-owner', SEED_PASSWORD: 'x'.repeat(257) };
    expect(() => parseConfig(env)).toThrow(/SEED_PASSWORD must be at most 256/);
  });

  it('throws for a SEED_USERNAME outside the username rule', () => {
    expect(() =>
      parseConfig({ ...BASE, SEED_USERNAME: 'Bad Name!', SEED_PASSWORD: PASSWORD }),
    ).toThrow(/SEED_USERNAME/);
  });
});

describe('assertTestDatabase', () => {
  const ok = { PGDATABASE: 'money_flow_test', PGHOST: '127.0.0.1', PGPORT: '55432' };

  it('accepts the local test database', () => {
    expect(() => assertTestDatabase(ok)).not.toThrow();
  });

  it('refuses the real database name', () => {
    expect(() => assertTestDatabase({ ...ok, PGDATABASE: 'money_flow' })).toThrow(/_test/);
  });

  it('refuses the default PostgreSQL port', () => {
    expect(() => assertTestDatabase({ ...ok, PGPORT: '5432' })).toThrow(/55432/);
  });

  it('refuses a remote host', () => {
    expect(() => assertTestDatabase({ ...ok, PGHOST: 'db' })).toThrow(/localhost/);
  });
});

describe('loadTestEnv', () => {
  it('puts MONEY_FLOW_TEST_DATABASE in place of the database of the file', () => {
    vi.stubEnv('MONEY_FLOW_TEST_DATABASE', 'zz_other_test');
    expect(loadTestEnv()['PGDATABASE']).toBe('zz_other_test');
  });

  it('keeps the database of the file for an empty setting', () => {
    vi.stubEnv('MONEY_FLOW_TEST_DATABASE', '');
    expect(loadTestEnv()['PGDATABASE']).toMatch(/_test$/);
  });

  it('does not let the setting name a database outside the tests', () => {
    vi.stubEnv('MONEY_FLOW_TEST_DATABASE', 'money_flow');
    expect(() => assertTestDatabase(loadTestEnv())).toThrow(/_test/);
  });
});

describe('testEnvFile', () => {
  it('defaults to private/.env.test', () => {
    expect(testEnvFile({})).toMatch(/[/\\]private[/\\]\.env\.test$/);
  });

  it('keeps the default for an empty setting', () => {
    expect(testEnvFile({ MONEY_FLOW_PRIVATE: '' })).toMatch(/[/\\]private[/\\]\.env\.test$/);
  });

  it('reads .env.test from the MONEY_FLOW_PRIVATE folder', () => {
    expect(testEnvFile({ MONEY_FLOW_PRIVATE: '/zz/private' })).toBe(
      join('/zz/private', '.env.test'),
    );
  });

  it('expands the home folder', () => {
    expect(testEnvFile({ MONEY_FLOW_PRIVATE: '~/zz' })).toBe(join(homedir(), 'zz', '.env.test'));
  });
});

describe('parseConfig mail', () => {
  const MAIL = {
    SMTP_HOST: 'smtp.example.test',
    SMTP_PORT: '465',
    SMTP_USER: 'zz-mailer',
    SMTP_PASSWORD: 'ZZ-smtp-value',
    MAIL_FROM: 'Money Flow <zz-from@example.test>',
    APP_URL: 'https://money.example.test:8443',
  };

  it('starts with no mail key and names all six', () => {
    expect(parseConfig(BASE).mail).toEqual({
      ready: false,
      keys: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'MAIL_FROM', 'APP_URL'],
    });
  });

  it('is ready with all six keys', () => {
    expect(parseConfig({ ...BASE, ...MAIL }).mail).toEqual({
      ready: true,
      smtp: { host: 'smtp.example.test', port: 465, user: 'zz-mailer', password: 'ZZ-smtp-value' },
      from: 'Money Flow <zz-from@example.test>',
      appUrl: 'https://money.example.test:8443',
    });
  });

  it.each(Object.keys(MAIL))('names %s alone when Compose passes it empty', (key) => {
    expect(parseConfig({ ...BASE, ...MAIL, [key]: '' }).mail).toEqual({
      ready: false,
      keys: [key],
    });
  });

  it.each([
    ['SMTP_PORT', 'abc'],
    ['SMTP_PORT', '0'],
    ['SMTP_PORT', '65536'],
    ['MAIL_FROM', 'Money Flow'],
    ['MAIL_FROM', 'zz-from@example.test\nBcc: zz-other@example.test'],
    ['APP_URL', 'http://money.example.test'],
    ['APP_URL', 'https://money.example.test/app'],
    ['APP_URL', 'https://money.example.test?a=1'],
    ['APP_URL', 'https://money.example.test#a'],
    ['APP_URL', 'https://zz-user@money.example.test'],
    ['APP_URL', 'money.example.test'],
    ['APP_URL', 'https://money.example.test//'],
  ])('names %s for the wrong value %j and does not throw', (key, value) => {
    expect(parseConfig({ ...BASE, ...MAIL, [key]: value }).mail).toEqual({
      ready: false,
      keys: [key],
    });
  });

  it.each([
    ['https://ZZ-Mac.local:8443', 'https://zz-mac.local:8443'],
    ['https://money.example.test:443/', 'https://money.example.test'],
  ])('takes the address %s, which a browser spells %s', (value, appUrl) => {
    expect(parseConfig({ ...BASE, ...MAIL, APP_URL: value }).mail).toMatchObject({
      ready: true,
      appUrl,
    });
  });

  it('takes an address with a slash at its end, and a plain sender address', () => {
    const { mail } = parseConfig({
      ...BASE,
      ...MAIL,
      APP_URL: 'https://money.example.test/',
      MAIL_FROM: 'zz-from@example.test',
    });

    expect(mail).toMatchObject({
      ready: true,
      appUrl: 'https://money.example.test',
      from: 'zz-from@example.test',
    });
  });
});
