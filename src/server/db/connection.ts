import { readFileSync } from 'node:fs';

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

export function getDatabaseSslConfig(
  env: DatabaseEnvironment = process.env,
  databaseUrl = getDatabaseUrl(env),
) {
  let urlMode: string | null = null;
  try {
    urlMode = new URL(databaseUrl).searchParams.get('sslmode');
  } catch {
    throw new Error('DATABASE_URL is not a valid PostgreSQL connection URL.');
  }

  const queryValue = new URL(databaseUrl).searchParams.get('ssl');
  if (
    urlMode?.toLowerCase() === 'disable' ||
    urlMode?.toLowerCase() === 'false' ||
    queryValue?.toLowerCase() === 'false'
  ) {
    throw new Error('Database TLS certificate verification cannot be disabled.');
  }

  const configuredMode = (
    env.DATABASE_SSL_MODE?.trim() ||
    urlMode ||
    (env.NODE_ENV === 'production' ? 'require' : '')
  ).toLowerCase();

  if (
    configuredMode &&
    !['require', 'verify-ca', 'verify-full'].includes(configuredMode)
  ) {
    throw new Error('Unsupported DATABASE_SSL_MODE. Use require, verify-ca or verify-full.');
  }
  if (!configuredMode) return undefined;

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
  };
}

export function getDatabasePoolConfig(
  env: DatabaseEnvironment = process.env,
) {
  const connectionString = getDatabaseUrl(env);
  const ssl = getDatabaseSslConfig(env, connectionString);
  const maxValue = Number.parseInt(env.DATABASE_POOL_MAX?.trim() || '10', 10);
  const max = Number.isInteger(maxValue) && maxValue > 0 ? maxValue : 10;

  return {
    connectionString,
    ...(ssl ? { ssl } : {}),
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  };
}
