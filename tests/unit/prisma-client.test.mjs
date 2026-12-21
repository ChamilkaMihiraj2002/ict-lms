import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const poolConfig = {
  connectionString: 'postgresql://test_user:placeholder@db.example.test:5432/ict_lms',
  ssl: { rejectUnauthorized: true },
  max: 10,
};

let originalPrisma;

async function loadPrisma(nodeEnv, cachedPrisma) {
  const pool = { name: 'mock-pool' };
  const adapter = { name: 'mock-adapter' };
  const client = { name: 'mock-client' };
  const Pool = vi.fn(function PoolConstructor() {
    return pool;
  });
  const PrismaPg = vi.fn(function AdapterConstructor() {
    return adapter;
  });
  const PrismaClient = vi.fn(function ClientConstructor() {
    return client;
  });
  const getDatabasePoolConfig = vi.fn(() => poolConfig);

  vi.stubEnv('NODE_ENV', nodeEnv);
  if (cachedPrisma) globalThis.prisma = cachedPrisma;

  vi.doMock('pg', () => ({ default: { Pool } }));
  vi.doMock('@prisma/adapter-pg', () => ({ PrismaPg }));
  vi.doMock('@prisma/client', () => ({ PrismaClient }));
  vi.doMock('@/server/db/connection', () => ({ getDatabasePoolConfig }));

  const prismaModule = await import('@/server/db/prisma');
  return {
    prismaModule,
    pool,
    adapter,
    client,
    Pool,
    PrismaPg,
    PrismaClient,
    getDatabasePoolConfig,
  };
}

describe('Prisma PostgreSQL client initialization', () => {
  beforeEach(() => {
    originalPrisma = globalThis.prisma;
    delete globalThis.prisma;
    vi.resetModules();
  });

  afterEach(() => {
    delete globalThis.prisma;
    if (originalPrisma !== undefined) globalThis.prisma = originalPrisma;
    vi.doUnmock('pg');
    vi.doUnmock('@prisma/adapter-pg');
    vi.doUnmock('@prisma/client');
    vi.doUnmock('@/server/db/connection');
  });

  it('creates a pool, adapter and Prisma client, then caches it outside production', async () => {
    const result = await loadPrisma('development');

    expect(result.getDatabasePoolConfig).toHaveBeenCalledOnce();
    expect(result.Pool).toHaveBeenCalledWith(poolConfig);
    expect(result.PrismaPg).toHaveBeenCalledWith(result.pool);
    expect(result.PrismaClient).toHaveBeenCalledWith({ adapter: result.adapter });
    expect(result.prismaModule.prisma).toBe(result.client);
    expect(globalThis.prisma).toBe(result.client);
  });

  it('reuses the existing Prisma client in development', async () => {
    const cachedPrisma = { name: 'cached-client' };
    const result = await loadPrisma('development', cachedPrisma);

    expect(result.prismaModule.prisma).toBe(cachedPrisma);
    expect(result.PrismaClient).not.toHaveBeenCalled();
    expect(globalThis.prisma).toBe(cachedPrisma);
  });

  it('does not cache the Prisma client in production', async () => {
    const result = await loadPrisma('production');

    expect(result.prismaModule.prisma).toBe(result.client);
    expect(globalThis.prisma).toBeUndefined();
  });
});
