import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import bcrypt from 'bcryptjs';
import { personalAdminIdentity, sealSecret } from '../src/server/auth/mfa.mjs';
import { passwordError } from '../src/server/auth/password.mjs';

const email = process.env.LMS_ADMIN_EMAIL?.trim();
const name = process.env.LMS_ADMIN_NAME?.trim();
const password = process.env.LMS_ADMIN_PASSWORD;
const enrollExisting = process.argv[2] === '--enroll-existing';
if (!personalAdminIdentity(name, email)) {
  throw new Error('Supply an individual administrator name and personal email.');
}
if (!enrollExisting && passwordError(password)) throw new Error(passwordError(password));
const totpSecret = sealSecret(process.env.LMS_ADMIN_TOTP_SECRET);
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
try {
  if (enrollExisting) {
    await prisma.$transaction(async tx => {
      const user = await tx.user.update({ where: { email, name, totpSecret: null }, data: { role: 'ADMIN', totpSecret } });
      await tx.authSession.deleteMany({ where: { userId: user.id } });
    });
  } else {
    await prisma.user.create({ data: { email: email.toLowerCase(), name, password: await bcrypt.hash(password, 12), role: 'ADMIN', grade: 13, totpSecret } });
  }
  console.log('Personal administrator account enrolled.');
} catch {
  console.error('Enrollment failed. Verify the database, identity and enrollment state.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
