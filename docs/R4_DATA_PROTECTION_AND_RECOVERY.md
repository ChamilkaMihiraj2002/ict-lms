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

Current implementation status:

- **Implemented and unit-tested:** PostgreSQL TLS mode enforcement, unsafe URL rejection, backup
  identity/schema validation helpers and restore-target guardrails.
- **Implemented but not end-to-end tested:** live PostgreSQL backup, 7-Zip encryption/verification,
  and restoration. They require an approved test service, database, and local PostgreSQL/7-Zip tools.
- **Pending external approval:** live test/staging allowlist values, production Supabase network
  restrictions, credentials, backup storage provider, retention, and approved RPO/RTO targets.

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
2. Replace unrestricted access with an allowlist containing only approved deployment source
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
  - certificate verification and hostname verification for `require` and `verify-full`;
  - certificate-chain-only verification for `verify-ca`;
  - rejection of insecure or conflicting URL TLS options;
  - optional `DATABASE_SSL_MODE`, `DATABASE_CA_CERT` and `DATABASE_CA_CERT_PATH`;
  - production TLS default of `verify-full`;
  - local development plaintext only when no explicit TLS mode is configured.
- Applied the shared configuration to the application Prisma adapter and seed script.
- Updated `.env.example` with one unmistakable database URL placeholder and safe variable names.

### Supabase connection compatibility

Status: **Documented but not configured**.

Before production deployment, the database administrator must identify whether the deployment
uses Supabase's direct or pooler endpoint and whether a custom CA is required by that endpoint.
Use the matching `DATABASE_URL` from Supabase in server-side deployment environment variables.
Configure `DATABASE_SSL_MODE` to `verify-full` unless the database administrator requires another
supported mode. If the URL includes an `sslmode` query parameter, the configured `DATABASE_SSL_MODE`
(or production's `verify-full` default) takes precedence. The application removes the URL parameter
before passing the URL to node-postgres, and rejects `sslmode=disable` and unsupported values.

Do not use `ssl=0`, `ssl=false`, `sslmode=disable`, `sslmode=prefer`, `sslmode=no-verify`,
`uselibpqcompat`, or any URL-provided certificate/key path. The application rejects these options.
Do not set `rejectUnauthorized=false` or add a broad certificate bypass.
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

Unit tests cover each supported TLS mode, hostname verification, custom CA configuration, unsafe
URL parameters, conflicting modes, pool limits and connection timeouts. The installed
node-postgres client is instantiated in the tests to confirm that the sanitized URL cannot replace
the explicit TLS object. Production secret values and live database connections are not used.

## T4.3 - Backup Theft or Deletion

### Existing implementation

- `scripts/backup/backup.ps1` creates PostgreSQL custom-format dumps using `PGSERVICE`.
- `scripts/backup/encrypt-backup.ps1` creates AES-256 7-Zip archives with encrypted headers.
- `scripts/backup/verify-backup.ps1` tests the encrypted archives.
- `.gitignore` excludes `scripts/backup/output/`, `*.dump` and `*.dump.7z`.

### Improved repository implementation

- Backup scripts accept a configurable output directory and 7-Zip executable path.
- The backup script writes timestamped metadata and a log without database credentials.
- The backup script queries the connected PostgreSQL server and records the service name,
  database name, actual server address and port in metadata.
- Metadata records UTC timestamp, file size, SHA-256 hash, format and archive validation status.
- PostgreSQL archive validation is followed by file and hash validation.
- Encryption requires matching source dump metadata, verifies the source hash/size, tests the
  created archive, and records the source identity and hash alongside the encrypted archive hash.
- Verification rechecks the encrypted archive hash/size against its metadata before recording a
  successful test, including the source identity and original backup timestamp.
- Backup and verification failures return a non-zero PowerShell result through script exceptions.
- The source service/database/server identity is queried before and after the dump. A changed
  identity discards the dump rather than recording an uncertain source.
- The source dump hash and size are checked before encryption; the encrypted archive is tested
  before its metadata is written.
- Verification checks the archive against its metadata and records a successful test only after
  the encrypted archive test succeeds.

Encryption passwords remain interactive input; scripts contain no password and metadata contains
no encryption key material.

Status: **Implemented and unit-tested for metadata/identity validation.** Actual database dump,
archive encryption and 7-Zip verification are **NOT EXECUTED** without an approved test service
and local toolchain. CI exercises the script orchestration with mocked PostgreSQL commands and a
local 7-Zip shim; these tests generate PowerShell coverage but do not perform real backup or
encryption operations.

Pre-existing dumps without a validated `.metadata.json` sidecar are rejected by the encryption
workflow; create a fresh backup so source identity and dump integrity are recorded together.
Run the local guardrail suite with:

```powershell
powershell.exe -NoProfile -File tests\backup\backup-security.tests.ps1
```

### Scheduled backup design

Status: **Documented but not configured**.

An authorized infrastructure administrator may schedule:

1. a database dump;
2. encrypted archive creation;
3. archive verification;
4. metadata and SHA-256 publication to the approved operations log;
5. an optional copy to an approved separate storage location.

Scheduling must run on a controlled Windows host or approved automation runner with `pg_dump`,
`pg_restore`, PostgreSQL service configuration and 7-Zip available. The schedule must send a
failure alert and non-zero runner status. Real backup credentials and storage keys must remain
outside the repository.

### Separate storage design

No cloud provider is approved. The storage design is provider-independent:

- maintain at least one copy outside the application/server filesystem;
- require encryption at rest and encrypted transport;
- restrict object access to backup operators and the recovery service account;
- disable public/list access;
- retain deployment, storage and key owner separation where practical;
- log successful and failed writes without logging backup contents or keys;
- define a restore test copy that is isolated from production.

The team must approve a provider, bucket/container name, network design, retention period and
role grants before storage is configured.

### Retention and key management

Numerical retention remains a Service Owner decision. Until approved:

- keep local generated files only for the configured operator-approved retention period;
- record backup age and latest successful verification;
- use key escrow or a password manager approved by the organization;
- require at least two trusted recovery custodians for key recovery;
- rotate encryption passwords periodically and retain the historical key only as required for
  restoring matching backups;
- never commit backup keys, passwords or real dump files.

## T4.4 - Failure to Recover After Data Loss

### Existing implementation

The existing backup scripts produce a PostgreSQL custom-format dump and encrypted 7-Zip archive.
The previous backup validation used `pg_restore --list`, which proves archive readability but
not successful restoration.

### Implemented repository improvements

`scripts/backup/restore-backup.ps1` provides a destructive-restore guardrail:

- requires a test/staging-only `PGSERVICE` name that matches `R4_RESTORE_ALLOWED_SERVICE`;
- requires `PGSERVICEFILE` and verifies the service entry host and `sslmode=verify-full` against
  the independently configured `R4_RESTORE_ALLOWED_HOST`;
- rejects production-like service/host/database values and PostgreSQL host/port/TLS environment
  overrides;
- requires the allowed database name, actual server IP and actual server port to be explicitly
  configured as `R4_RESTORE_ALLOWED_DATABASE`, `R4_RESTORE_ALLOWED_SERVER_ADDRESS` and
  `R4_RESTORE_ALLOWED_SERVER_PORT`;
- connects read-only only after local allowlist checks and compares `current_database()`,
  `inet_server_addr()` and `inet_server_port()` with the approved identity;
- displays the verified service, configured host, live server address/port and database before
  requiring the exact interactive confirmation `RESTORE <database> ON <server-IP>`;
- requires `pg_restore`, `psql` and 7-Zip availability;
- tests the encrypted archive before extraction;
- extracts exactly one dump to an isolated temporary directory;
- verifies the extracted dump hash and size against the encrypted sidecar metadata;
- validates the custom-format archive with `pg_restore --list`;
- preserves `pg_restore --exit-on-error`;
- re-verifies live target identity after the restore;
- checks every Prisma model table, every repository migration as successfully applied, and absence
  of unfinished migrations before recording a successful recovery;
- records verified source and target identities, archive/source hashes, original backup timestamp,
  recovery duration and schema validation results.

The script does not create a database and does not run automatically. The live identity query is
read-only and occurs only after the local service/host/database allowlist checks. A service profile
or actual server identity that is missing, mismatched or production-like fails closed.

### Recovery procedure

Status: **Implemented and tested with mocked safety/schema dependencies.** The restore workflow
is exercised without a database connection; an end-to-end restore is **NOT EXECUTED** until an
authorized isolated test database and service configuration are provided.

Before running recovery, an administrator must configure an approved service entry in
`PGSERVICEFILE` with one `host`, one `port`, and `sslmode=verify-full`. Set `PGSERVICE` and the
`R4_RESTORE_ALLOWED_*` values to the exact approved service, host, target database, server IP and
server port. Do not copy production values into this configuration. Any endpoint change requires
re-verification and explicit approval.

1. Obtain approval and identify the isolated test/staging database and service configuration.
2. Verify the database name, service endpoint, actual server IP and actual server port out-of-band
   with the infrastructure administrator.
3. Verify the encrypted archive and metadata outside the application network.
4. Run:

   ```powershell
   .\scripts\backup\restore-backup.ps1 `
     -EncryptedBackup ".\scripts\backup\output\ict_lms_YYYYMMDD_HHMMSS.dump.7z" `
     -TargetDatabaseName "ict_lms_recovery_test"
   ```

5. Review the displayed live service, host, server address/port and database, then type the exact
   confirmation token printed in the prompt.
6. Record start/end time, source backup timestamp, source/target identities, result and schema
   verification outcome.
7. Run representative record-count and referential-integrity checks.
8. Confirm that application login, course, progress and quiz read paths work in the test database.
9. Retain the recovery evidence without credentials or real customer records.

Do not run this script against production or an unknown database.

### RPO and RTO

RPO and RTO numerical targets remain **Pending Service Owner approval**:

- **Approved RPO**: Pending
- **Approved RTO**: Pending
- RPO measurement: elapsed time between the `sourceBackupTimestamp` of the latest successfully
  encrypted and verified backup and the incident start time.
- RTO measurement: elapsed time from the recovery incident start to a verified test application
  accepting read/write traffic on the recovered database.
- Record actual recovery duration and verified source/target identity in recovery metadata during
  authorized tests.
- Record the latest successfully recoverable backup timestamp separately from failed or
  unverified backup files.

### Periodic testing checklist

- restore the latest verified encrypted backup into an isolated test database;
- verify schema migration state;
- compare representative table counts and referential integrity;
- verify authentication and a sample student/admin workflow;
- record actual RPO/RTO measurements if approved targets exist;
- document failures and remediation, with no production credentials or data;
- repeat at a Service Owner-approved frequency.
