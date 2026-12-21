# R4 - Data Protection and Recovery

## Scope and status

This document distinguishes repository implementation from infrastructure actions that require
team approval. No Supabase dashboard setting, deployment environment, production credential,
backup provider, or production database has been changed by this implementation.

Status terms:

- **Implemented and tested**: present in the repository and exercised by a test command.
- **Implemented but not tested**: present in the repository, but external prerequisites prevent a test.
- **Documented but not configured**: described for an authorized operator, with no infrastructure change made.
- **Pending external approval**: requires the Service Owner or infrastructure administrator.

## T4.1 - Unauthorized Remote Database Access or Alteration

### Existing implementation

- The application uses `DATABASE_URL` with Prisma and the PostgreSQL adapter in
  [src/server/db/prisma.ts](../src/server/db/prisma.ts). This connection is server-side.
- Prisma is also loaded by server-only CLI configuration and the seed script.
- Every route under `src/app/api/admin/` uses `requireAdminActor()`, which calls
  `requireUser('ADMIN')`.
- `requireUser` verifies the current session, reloads the user role from the database, requires
  MFA for administrator sessions, and denies mismatched roles.
- Administrative classroom mutations use `requireUser('ADMIN')`.
- Existing unit and integration tests cover unauthenticated and non-administrator access to
  administrative routes.

### Problems addressed

The repository did not document network restrictions or database-role boundaries. Supabase
network controls and database role grants are external infrastructure and could not be safely
configured from repository content alone.

### Repository improvements

- Added static access-policy tests for all administrative API route modules.
- Added static checks that database environment variables are not exposed as public variables.
- Documented the least-privilege roles and approved-source network controls below.

### Database least-privilege requirements

The application database role should, at minimum:

- connect to the application database;
- use required schemas;
- select, insert, update and delete only the tables used by application migrations;
- have no Supabase dashboard/service-role access;
- not own the database or have `BYPASSRLS`, `SUPERUSER`, `CREATEDB` or `CREATEROLE`.

Migration and recovery operations require separate operator-controlled credentials. The normal
application role must not be used for destructive restore operations or administrative SQL.
Supabase Row Level Security is an additional control, not a replacement for server API
authorization.

### Supabase network restriction guide

Status: **Pending external approval**.

An infrastructure administrator must confirm the exact approved egress addresses for the
application deployment before changing restrictions. Do not use an inferred or placeholder IP.

Required target configuration:

1. In Supabase project database/network settings, identify the database connection endpoints used
   by the application.
2. Replace unrestricted access with a allowlist containing only approved deployment source
   addresses or approved network ranges.
3. If the deployment provider changes source IPs, use the provider's fixed egress service or
   private networking. Do not create a broad allowlist as a workaround.
4. Restrict direct database administration to the administrator VPN or approved administrative
   source network.
5. Require TLS and least-privilege database credentials even when network restrictions exist.
6. Record the change owner, timestamp and rollback path. Test from approved and denied sources.

### Authorized and unauthorized connectivity test procedure

From an approved deployment/network source:

1. Run the normal read-only application health check.
2. Verify login and an approved read operation.
3. Verify the application can complete Prisma migrations with the migration credential if a
   migration window is authorized.

From an unauthorized source:

1. Attempt a direct PostgreSQL TLS connection using a test credential.
2. The connection must be refused before authentication.
3. Verify no database error, credential or schema information is disclosed.
4. Re-run the application API test suite and confirm unauthenticated requests return `401` and
   non-administrator requests return `403`.

Record only pass/fail results, timestamps and source classifications. Do not record credentials.

### T4.1 test cases

The static access-policy test validates:

- every route in `src/app/api/admin/` contains an administrator check;
- administrative classroom mutation routes contain an `ADMIN` check;
- database credentials are not represented as public `NEXT_PUBLIC_*` variables.

These tests supplement the existing route and integration tests that exercise `401` and `403`
responses.

## T4.2 - Database Credential Exposure

### Existing implementation

- `DATABASE_URL` is used by Prisma, the seed script and the PostgreSQL adapter.
- `.env`, `.env.local` and other `.env*` files are ignored by Git, except for the example file.
- `.env.example` contains placeholders and is not a credential source.
- Existing API error handling returns generic database failure messages and logs an opaque
  request failure message.
- The repository had no explicit PostgreSQL certificate-validation configuration.

### Implemented repository improvements

- Added a shared PostgreSQL pool configuration with:
  - required `DATABASE_URL`;
  - bounded pool and connection timeout settings;
  - `rejectUnauthorized: true`;
  - rejection of `sslmode=disable` and insecure false SSL settings;
  - optional `DATABASE_SSL_MODE`, `DATABASE_CA_CERT` and `DATABASE_CA_CERT_PATH`;
  - production TLS default of `require`.
- Applied the shared configuration to the application Prisma adapter and seed script.
- Updated `.env.example` with placeholders and safe variable names.

### Supabase connection compatibility

Status: **Documented but not configured**.

Before production deployment, the database administrator must identify whether the deployment
uses Supabase's direct or pooler endpoint and whether a custom CA is required by that endpoint.
Use the matching `DATABASE_URL` from Supabase in server-side deployment environment variables.
The URL may include `sslmode=require`, `verify-full` or the equivalent approved mode.

Do not enable `sslmode=disable`, set `rejectUnauthorized=false`, or add a broad certificate bypass.
If Supabase certificate validation requires an explicit CA, configure `DATABASE_CA_CERT` or a secret
mounted file referenced by `DATABASE_CA_CERT_PATH`; never place a real certificate or key in Git.

### Environment variable and secret lifecycle

Deployment operators must:

1. store `DATABASE_URL` as an encrypted platform secret;
2. grant access only to required application and migration roles;
3. never expose it to a browser or `NEXT_PUBLIC_*` variable;
4. use separate migration and application credentials where supported;
5. change both the database password and environment secret together during rotation;
6. verify application health and revoke the old credential after rollback is no longer possible;
7. remove old credentials from deployment logs and secret history.

Actual secret values must not be pasted into this repository or chat. No password reset or
production credential change is performed here.

### Secret exposure checks

The repository should be checked with:

- `git grep -n -E '(postgresql://[^[:space:]]+:[^[:space:]]+@|DATABASE_URL=)'`
- a secret-scanning tool approved by the team;
- review of Git history for committed `.env` or credential files.

The team should use placeholders in `.env.example` and audit CI logs before enabling verbose
database logging.

### T4.2 test cases

Unit tests cover missing `DATABASE_URL`, rejected disable modes, certificate-validation defaults,
pool limits and connection timeouts. Production secret values and live database connections are
not used.
