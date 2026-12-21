import { describe, expect, it } from 'vitest';
import {
  getDatabasePoolConfig,
  getDatabaseSslConfig,
} from '@/server/db/connection';

describe('R4.2 database connection security', () => {
  it('requires DATABASE_URL', () => {
    expect(() => getDatabasePoolConfig({ NODE_ENV: 'production' }))
      .toThrow(/DATABASE_URL/);
  });

  it('rejects explicitly insecure database SSL modes', () => {
    for (const sslmode of ['disable', 'false']) {
      expect(() => getDatabaseSslConfig(
        { NODE_ENV: 'development' },
        `postgresql://user:placeholder@localhost:5432/db?sslmode=${sslmode}`,
      )).toThrow(/cannot be disabled/);
    }
  });

  it('uses certificate validation for production connections', () => {
    const ssl = getDatabaseSslConfig(
      { NODE_ENV: 'production', DATABASE_SSL_MODE: 'verify-full' },
      'postgresql://user:placeholder@database.example:5432/db',
    );

    expect(ssl).toEqual({ rejectUnauthorized: true });
  });

  it('limits pool size and retains safe defaults', () => {
    const config = getDatabasePoolConfig({
      DATABASE_URL: 'postgresql://user:placeholder@localhost:5432/db',
      DATABASE_SSL_MODE: 'require',
      DATABASE_POOL_MAX: '12',
    });

    expect(config.max).toBe(12);
    expect(config.connectionTimeoutMillis).toBe(10_000);
    expect(config.idleTimeoutMillis).toBe(30_000);
    expect(config.ssl.rejectUnauthorized).toBe(true);
  });
});
