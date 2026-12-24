import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import pg from 'pg';
import {
  getDatabasePoolConfig,
  getDatabaseSslConfig,
} from '@/server/db/connection';

const baseUrl = 'postgresql://test_user:placeholder@db.example.test:5432/ict_lms';

describe('R4.2 database connection security', () => {
  it('requires DATABASE_URL', () => {
    expect(() => getDatabasePoolConfig({ NODE_ENV: 'production' }))
      .toThrow(/DATABASE_URL/);
  });

  it('rejects malformed PostgreSQL URLs', () => {
    expect(() => getDatabasePoolConfig({
      DATABASE_URL: 'not-a-valid-url',
      NODE_ENV: 'production',
    })).toThrow(/not a valid PostgreSQL connection URL/);
  });

  it.each(['require', 'verify-ca', 'verify-full'])(
    'enforces certificate validation and strips sslmode=%s before node-postgres parses the URL',
    (mode) => {
      const config = getDatabasePoolConfig({
        DATABASE_URL: `${baseUrl}?sslmode=${mode}`,
        DATABASE_SSL_MODE: mode,
        NODE_ENV: 'production',
      });

      expect(config.connectionString).not.toMatch(/sslmode/i);
      expect(config.ssl.rejectUnauthorized).toBe(true);

      const client = new pg.Client(config);
      expect(client.connectionParameters.ssl.rejectUnauthorized).toBe(true);
      expect(client.connectionParameters.ssl.checkServerIdentity).toBeTypeOf('function');
    },
  );

  it('uses hostname validation for require and verify-full but not verify-ca', () => {
    const certificate = {
      subject: { CN: 'database.example.test' },
      subjectaltname: 'DNS:database.example.test',
    };
    const tlsOptions = mode => getDatabaseSslConfig(
      { DATABASE_SSL_MODE: mode },
      baseUrl,
    );

    expect(tlsOptions('require').checkServerIdentity('wrong.example.test', certificate))
      .toBeInstanceOf(Error);
    expect(tlsOptions('verify-full').checkServerIdentity('wrong.example.test', certificate))
      .toBeInstanceOf(Error);
    expect(tlsOptions('verify-ca').checkServerIdentity('wrong.example.test', certificate))
      .toBeUndefined();
  });

  it('uses a supplied CA with each certificate-validating mode', () => {
    for (const mode of ['require', 'verify-ca', 'verify-full']) {
      const ssl = getDatabaseSslConfig({
        DATABASE_SSL_MODE: mode,
        DATABASE_CA_CERT: '-----BEGIN CERTIFICATE-----\nplaceholder\n-----END CERTIFICATE-----',
      }, baseUrl);

      expect(ssl.ca).toContain('BEGIN CERTIFICATE');
      expect(ssl.rejectUnauthorized).toBe(true);
    }
  });

  it('loads a custom CA from the configured file path', () => {
    const directory = mkdtempSync(join(tmpdir(), 'ict-lms-ca-'));
    const certificatePath = join(directory, 'ca.pem');
    const certificate = '-----BEGIN CERTIFICATE-----\nplaceholder\n-----END CERTIFICATE-----';
    writeFileSync(certificatePath, certificate);

    try {
      expect(getDatabaseSslConfig({
        DATABASE_SSL_MODE: 'verify-full',
        DATABASE_CA_CERT_PATH: certificatePath,
      }, baseUrl).ca).toBe(certificate);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each([
    'sslmode=disable',
    'sslmode=prefer',
    'sslmode=no-verify',
    'sslmode=false',
    'ssl=0',
    'ssl=false',
    'ssl=no-verify',
    'sslrootcert=/tmp/root.crt',
    'sslcert=/tmp/client.crt',
    'sslkey=/tmp/client.key',
    'uselibpqcompat=true',
    'SSL=0',
    'SSLROOTCERT=/tmp/root.crt',
  ])('rejects unsafe or conflicting URL parameter %s', parameter => {
    expect(() => getDatabasePoolConfig({
      DATABASE_URL: `${baseUrl}?${parameter}`,
      NODE_ENV: 'production',
    })).toThrow();
  });

  it('rejects explicit TLS disablement and uses the configured mode over the URL mode', () => {
    expect(() => getDatabaseSslConfig({
      DATABASE_SSL_MODE: 'disable',
      NODE_ENV: 'development',
    }, baseUrl)).toThrow(/cannot be disabled/);

    const config = getDatabasePoolConfig({
      DATABASE_URL: `${baseUrl}?sslmode=require`,
      DATABASE_SSL_MODE: 'verify-full',
    });
    expect(config.connectionString).not.toMatch(/sslmode/i);
    expect(config.ssl.checkServerIdentity).toBeTypeOf('function');
  });

  it('rejects unsupported SSL modes', () => {
    expect(() => getDatabaseSslConfig({
      DATABASE_SSL_MODE: 'prefer',
      NODE_ENV: 'development',
    }, baseUrl)).toThrow(/Unsupported database SSL mode/);
  });

  it('fails closed when the configured CA file cannot be read', () => {
    expect(() => getDatabaseSslConfig({
      DATABASE_SSL_MODE: 'verify-full',
      DATABASE_CA_CERT_PATH: join(tmpdir(), 'missing-r4-ca.pem'),
    }, baseUrl)).toThrow(/DATABASE_CA_CERT_PATH could not be read/);
  });

  it('does not let a production URL weaken the verify-full default', () => {
    const config = getDatabasePoolConfig({
      DATABASE_URL: `${baseUrl}?sslmode=verify-ca`,
      NODE_ENV: 'production',
    });

    expect(config.connectionString).not.toMatch(/sslmode/i);
    expect(config.ssl.checkServerIdentity).toBeTypeOf('function');
  });

  it('rejects duplicate SSL modes and unsupported protocols', () => {
    expect(() => getDatabasePoolConfig({
      DATABASE_URL: `${baseUrl}?sslmode=require&sslmode=verify-full`,
    })).toThrow(/multiple sslmode/);
    expect(() => getDatabasePoolConfig({
      DATABASE_URL: 'https://db.example.test/ict_lms',
      DATABASE_SSL_MODE: 'verify-full',
    })).toThrow(/postgres.*protocol/i);
  });

  it('uses verify-full by default in production and explicit plaintext only for local development', () => {
    expect(getDatabaseSslConfig({ NODE_ENV: 'production' }, baseUrl))
      .toMatchObject({ rejectUnauthorized: true });
    expect(getDatabaseSslConfig({ NODE_ENV: 'development' }, baseUrl)).toBe(false);
  });

  it('limits pool size and retains safe defaults', () => {
    const config = getDatabasePoolConfig({
      DATABASE_URL: baseUrl,
      DATABASE_SSL_MODE: 'require',
      DATABASE_POOL_MAX: '12',
    });

    expect(config.max).toBe(12);
    expect(config.connectionTimeoutMillis).toBe(10_000);
    expect(config.idleTimeoutMillis).toBe(30_000);
    expect(config.ssl.rejectUnauthorized).toBe(true);
  });

  it('contains one unmistakable DATABASE_URL placeholder in the example', () => {
    const example = readFileSync('.env.example', 'utf8');
    const databaseUrls = example.match(/^DATABASE_URL=/gm) ?? [];
    expect(databaseUrls).toHaveLength(1);
    expect(example).toContain('DATABASE_URL="REPLACE_WITH_COMPLETE_POSTGRESQL_DATABASE_URL"');
    expect(example).not.toMatch(/^DATABASE_URL=.*(?:DATABASE_HOST|DATABASE_PASSWORD)/m);
  });
});
