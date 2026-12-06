import { describe, expect, it } from 'vitest';
import { assertTestDatabase } from '../test/global-setup.ts';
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
