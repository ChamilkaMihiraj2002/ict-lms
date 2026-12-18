import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/prisma';

function key(kind: string, value: string) {
  if (!process.env.JWT_SECRET) throw new Error('Configure JWT_SECRET.');
  return createHmac('sha256', process.env.JWT_SECRET).update(kind + '/' + value).digest('hex');
}

export function loginKeys(request: Request, email: string) {
  // Set this only behind an ingress that overwrites this header on every request.
  const header = process.env.AUTH_CLIENT_IP_HEADER;
  const ip = header && request.headers.get(header)?.trim();
  const address = ip && isIP(ip) ? (isIP(ip) === 6 ? new URL('https://[' + ip + ']').hostname : ip) : 'unknown';
  return { account: key('account', email), ip: key('ip', address) };
}

async function reserve(tx: Prisma.TransactionClient, key: string, limit: number) {
  const rows = await tx.$queryRaw<{ expiresAt: Date }[]>`
    INSERT INTO "LoginBucket" ("key", "attempts", "expiresAt") VALUES (${key}, 1, NOW() + INTERVAL '15 minutes')
    ON CONFLICT ("key") DO UPDATE SET
      "attempts" = CASE WHEN "LoginBucket"."expiresAt" <= NOW() THEN 1 ELSE "LoginBucket"."attempts" + 1 END,
      "expiresAt" = CASE WHEN "LoginBucket"."expiresAt" <= NOW() THEN EXCLUDED."expiresAt" ELSE "LoginBucket"."expiresAt" END
    WHERE "LoginBucket"."expiresAt" <= NOW() OR "LoginBucket"."attempts" < ${limit}
    RETURNING "expiresAt"`;
  return rows[0]?.expiresAt;
}

export async function reserveLogin(keys: ReturnType<typeof loginKeys>) {
  return prisma.$transaction(async tx => {
    const ip = await reserve(tx, keys.ip, 30);
    if (!ip) return null;
    const account = await reserve(tx, keys.account, 5);
    return account ? { ip, account } : null;
  });
}
