import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();

function routeFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return routeFiles(path);
    return entry.name === 'route.ts' ? [path] : [];
  });
}

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:ts|tsx|js|jsx|mjs)$/.test(entry.name) ? [path] : [];
  });
}

describe('R4.1 database access policy', () => {
  it('protects every administrative API route with an admin authorization check', () => {
    const adminDirectory = join(root, 'src/app/api/admin');

    for (const file of routeFiles(adminDirectory)) {
      const source = readFileSync(file, 'utf8');
      expect(
        /requireAdminActor\(\)|requireUser\(['"]ADMIN['"]\)/.test(source),
        `${relative(root, file)} is missing an ADMIN authorization check`,
      ).toBe(true);
    }
  });

  it('requires ADMIN authorization for administrative classroom mutations', () => {
    for (const relativePath of [
      'src/app/api/classroom/route.ts',
      'src/app/api/classroom/submissions/route.ts',
    ]) {
      const source = readFileSync(join(root, relativePath), 'utf8');
      expect(
        /requireUser\(['"]ADMIN['"]\)/.test(source),
        `${relativePath} is missing an ADMIN authorization check`,
      ).toBe(true);
    }
  });

  it('does not expose database environment variables through NEXT_PUBLIC variables', () => {
    const envExample = readFileSync(join(root, '.env.example'), 'utf8');

    expect(envExample).not.toMatch(/NEXT_PUBLIC_/);

    for (const file of sourceFiles(join(root, 'src'))) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/NEXT_PUBLIC_DATABASE_URL|NEXT_PUBLIC_SUPABASE/);
    }
  });
});
