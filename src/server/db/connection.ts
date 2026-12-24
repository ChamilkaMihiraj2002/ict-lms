import { readFileSync } from 'node:fs';
import { checkServerIdentity } from 'node:tls';

export type DatabaseEnvironment = {
  DATABASE_URL?: string;
  DATABASE_SSL_MODE?: string;
  DATABASE_CA_CERT?: string;
  DATABASE_CA_CERT_PATH?: string;
  DATABASE_POOL_MAX?: string;
  NODE_ENV?: string;
};

export function getDatabaseUrl(env: DatabaseEnvironment = process.env) {
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not configured.');
  }
  return databaseUrl;
}

function parseDatabaseUrl(databaseUrl: string) {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL is not a valid PostgreSQL connection URL.');
  }

  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('DATABASE_URL must use the postgres or postgresql protocol.');
  }

  const entries = Array.from(url.searchParams.entries());
  const sslModes = entries
    .filter(([key]) => key.toLowerCase() === 'sslmode')
    .map(([, value]) => value);
  if (sslModes.length > 1) {
    throw new Error('DATABASE_URL must not contain multiple sslmode parameters.');
  }
  const urlMode = sslModes[0]?.trim().toLowerCase();

  for (const parameter of ['ssl', 'sslcert', 'sslkey', 'sslrootcert', 'uselibpqcompat']) {
    if (entries.some(([key]) => key.toLowerCase() === parameter)) {
      throw new Error(
        `DATABASE_URL must not contain ${parameter}; configure TLS with DATABASE_SSL_MODE and DATABASE_CA_CERT instead.`,
      );
    }
  }

  return { url, urlMode };
}

function resolveSslMode(env: DatabaseEnvironment, urlMode: string | undefined) {
  const environmentMode = env.DATABASE_SSL_MODE?.trim().toLowerCase();
  const productionDefault = env.NODE_ENV === 'production' ? 'verify-full' : undefined;
  const authoritativeMode = environmentMode || productionDefault;
  if (urlMode === 'disable') {
    throw new Error('Database TLS cannot be disabled by an explicit setting or in production.');
  }
  if (urlMode && !['require', 'verify-ca', 'verify-full'].includes(urlMode)) {
    throw new Error(
      'Unsupported database SSL mode. Use require, verify-ca or verify-full.',
    );
  }

  const mode = authoritativeMode || urlMode || 'disable';
  if (!['require', 'verify-ca', 'verify-full', 'disable'].includes(mode)) {
    throw new Error(
      'Unsupported database SSL mode. Use require, verify-ca or verify-full.',
    );
  }
  if (
    mode === 'disable' &&
    (environmentMode !== undefined || urlMode !== undefined || env.NODE_ENV === 'production')
  ) {
    throw new Error('Database TLS cannot be disabled by an explicit setting or in production.');
  }
  return mode;
}

export function getDatabaseSslConfig(
  env: DatabaseEnvironment = process.env,
  databaseUrl = getDatabaseUrl(env),
) {
  const { urlMode } = parseDatabaseUrl(databaseUrl);
  const mode = resolveSslMode(env, urlMode);
  if (mode === 'disable') return false;

  let ca = env.DATABASE_CA_CERT?.trim();
  if (!ca && env.DATABASE_CA_CERT_PATH?.trim()) {
    try {
      ca = readFileSync(env.DATABASE_CA_CERT_PATH.trim(), 'utf8');
    } catch {
      throw new Error('The configured DATABASE_CA_CERT_PATH could not be read.');
    }
  }

  return {
    rejectUnauthorized: true,
    ...(ca ? { ca } : {}),
    checkServerIdentity:
      mode === 'verify-ca' ? () => undefined : checkServerIdentity,
  };
}

export function getDatabasePoolConfig(
  env: DatabaseEnvironment = process.env,
) {
  const databaseUrl = getDatabaseUrl(env);
  const { url } = parseDatabaseUrl(databaseUrl);
  const ssl = getDatabaseSslConfig(env, databaseUrl);
  for (const [key] of Array.from(url.searchParams.entries())) {
    if (['sslmode', 'ssl'].includes(key.toLowerCase())) {
      url.searchParams.delete(key);
    }
  }
  const maxValue = Number.parseInt(env.DATABASE_POOL_MAX?.trim() || '10', 10);
  const max = Number.isInteger(maxValue) && maxValue > 0 ? maxValue : 10;

  return {
    connectionString: url.toString(),
    ssl,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  };
}
