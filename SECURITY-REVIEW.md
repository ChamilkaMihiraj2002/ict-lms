# R4 Security Review Findings

**Reviewed:** 2026-12-21
**Branch:** `security/r4-data-protection-225127G`
**Scope:** Restore target safety, PostgreSQL TLS configuration, environment examples, and backup integrity.

This review records implementation risks found in the R4 branch. All six findings have now been
addressed in the implementation and regression tests on this branch. Production connectivity,
restoration, credential changes and backup uploads were not performed.

These six findings concern security-control implementation. They are distinct from the separate
SonarCloud new-code coverage gate; its PowerShell coverage gap and CI/reporting correction are
recorded below. Unit tests and mocked script tests do not constitute a live backup or restore.

## Findings

| # | Severity | File and lines | Finding | Confidence |
|---|---|---|---|---:|
| 1 | High | `scripts/backup/restore-backup.ps1:18-24,70` | The database-name heuristic and non-empty `PGSERVICE` check do not verify the actual server identity. A service may still point to production. The target name is interpolated into a libpq connection string without a strict identifier allowlist. | 9/10 |
| 2 | High | `src/server/db/connection.ts:24-33,69-79` | TLS URL values including `ssl=0` and `ssl=no-verify` are not rejected. Node-postgres parses connection-string SSL settings, which can replace the explicit `ssl` object and weaken verification. | 9/10 |
| 3 | Medium | `src/server/db/connection.ts:54-62`; `.env.example:1-5` | URL TLS parameters can replace explicit TLS settings, including a configured custom CA. The example combines `sslmode=require` and `DATABASE_SSL_MODE=verify-full`, leaving conflicting sources of configuration. | 9/10 |
| 4 | Medium | `scripts/backup/restore-backup.ps1:85-104` | Restore metadata reports success when the query succeeds even if no expected application tables were restored. | 9/10 |
| 5 | Medium | `scripts/backup/backup.ps1:12-15,83-93`; `scripts/backup/restore-backup.ps1:92-104` | Backup and recovery metadata do not include a verified source/target server identity, reducing the ability to establish which environment produced or received a backup. | 8/10 |
| 6 | Low | `.env.example:1-5` | The placeholder URL can be copied literally and interpreted as a connection to a host named `DATABASE_HOST`, rather than a clear instruction to replace the entire URL. | 10/10 |

## Recommended corrections

1. Require an explicitly approved test/staging service identity. Resolve the connected host and
   database before restore, reject production or unknown identities, display the resolved target,
   and require confirmation. Restrict database identifiers to safe characters.
2. Parse and validate every PostgreSQL URL SSL parameter. Reject insecure values and remove URL
   TLS parameters before passing the connection string to node-postgres, so the validated TLS
   object remains authoritative.
3. Use one documented SSL mode source. Define `require`, `verify-ca`, and `verify-full` behavior,
   retain custom CA validation, and enforce hostname validation for `verify-full`.
4. Verify the expected application schema after restore and fail if required tables or migration
   state are absent.
5. Record a non-secret, verified service/server/database identity in backup and recovery metadata.
6. Make the example URL unmistakably non-runnable until the operator replaces it.

## Resolution status

| Finding | Resolution |
|---|---|
| 1 | Restore requires an exact test/staging service, approved service-file host, actual live database/server address/port allowlist, and interactive identity-bound confirmation. |
| 2 | TLS URL options that could disable or replace verification are rejected; validated TLS configuration is passed with a normalized URL. |
| 3 | `require`, `verify-ca` and `verify-full` have explicit certificate/hostname behavior; URL/environment modes must agree and custom CA values are preserved. |
| 4 | Restore compares every Prisma model table and repository migration state before writing success metadata. |
| 5 | Backup and recovery metadata record verified non-secret source and target identities; source hashes and timestamps are linked through encryption and verification. |
| 6 | `.env.example` contains one unmistakable replacement placeholder for `DATABASE_URL`. |

## SonarCloud coverage follow-up

The CI workflow now runs the PowerShell guardrails with Pester code coverage, converts the
resulting JaCoCo line data to SonarCloud's generic coverage format, and imports it alongside the
Vitest LCOV report. PowerShell files remain in Sonar source analysis; no source files or coverage
requirements are excluded.

The PowerShell script tests invoke the backup, encryption, verification and restore flows with
mocked PostgreSQL commands and a local 7-Zip shim. They do not connect to a database or perform
real encryption or restoration. The SonarCloud Quality Gate must be re-evaluated by CI after this
change; local test success alone does not establish that the gate has passed.

## Review basis

The project currently resolves `pg` 8.23.0 and `pg-connection-string` 2.14.0. The official
node-postgres SSL documentation warns that URL TLS parameters can replace a separately supplied
`ssl` object. The connection-string parser also interprets SSL URL options when building the
client configuration. Production connectivity and restore behavior were deliberately not tested.
