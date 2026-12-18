# ICT tuition LMS

An ICT learning and tuition workspace for Grades 6–13, with English and Sinhala teaching cohorts. Built with Next.js, React, Prisma and PostgreSQL.

Students can study ordered lessons, watch videos, access papers, track completed lessons across devices, take automatically graded quizzes, submit assignments and read teacher feedback. The classroom includes announcements, scheduled classes, meeting links and calendar downloads.

Teachers use **Admin → Classroom & Assignments** to publish activities for a grade and medium, review student submissions and return marks. **Students** manages class grades, teaching medium and roles. Existing course, lesson, quiz and paper editors remain available.

## Project structure

Application code lives in `src/`: `app/` defines pages and API routes, `features/` groups LMS components and logic by domain, `components/` holds shared UI, and `server/` contains authentication and database access. The `@/` import alias resolves to `src/`.

Prisma files, public assets, scripts, tests and configuration stay at the project root. See [the folder structure guide](docs/FOLDER_STRUCTURE.md) for the directory tree and conventions.

## Local setup

Use Node.js 24+ and PostgreSQL. Copy `.env.example` to `.env` and configure `DATABASE_URL` and a random `JWT_SECRET`. The app and CLI must point to the same database; check for overrides in `.env.local`.

```sh
npm ci
npm run db:migrate
npm run dev
```

**Existing installations:** follow [the migration guide](docs/MIGRATIONS.md) before running `db:migrate`. An existing database created using `db push` needs to be baselined first.

To load the English and Sinhala demo content into your development database, run the following after migration:

```sh
ALLOW_DEMO_SEED=true npm run db:seed
```

Register a personal student account at `/register`. Seeded student records use random credentials. The seed preserves existing passwords.

### Administrator enrollment

Verify the person's identity and individual mailbox before granting access. Set `LMS_ADMIN_NAME`, `LMS_ADMIN_EMAIL`, and `LMS_ADMIN_PASSWORD` in a private environment. Generate a unique 32-character Base32 secret in a password manager and supply it as `LMS_ADMIN_TOTP_SECRET`. Enroll that secret in the owner's authenticator using six digits, SHA-1 and a 30-second interval. Run the CLI with the same database and `JWT_SECRET` as the server, then clear the provisioning variables.

```sh
node scripts/create-admin.mjs
```

For a verified existing user, supply their exact stored name and email, then run `node scripts/create-admin.mjs --enroll-existing`. This grants administrator access, preserves their password, invalidates their sessions and requires a previously unenrolled account. Legacy administrators need enrollment before signing in. The migration demotes the known shared seed administrator and invalidates its published credential. Review other historical administrators against the staff roster before enrollment.

### Authentication operations

Serve the application over HTTPS. Configure `AUTH_CLIENT_IP_HEADER` with the single-address header overwritten by your trusted reverse proxy (for example `x-real-ip`) and restrict direct access to the app. Missing or invalid addresses share one conservative bucket. Five failed attempts per normalized email or thirty per IP consume the 15-minute allowance. Successful attempts return their reserved slots.

Sessions last seven days. Logout revokes the current session. Changing a password in Profile signs out every device. Upgrade invalidates previously issued JWTs. Keep `JWT_SECRET` stable and backed up because it protects the encrypted authenticator seeds and pseudonymous throttle keys.

The PostgreSQL `AuthAudit` table receives Process 5.0 events. F08 records a failed or blocked attempt with keyed account and IP identifiers. F07 records registration, sign-in, logout and password change with the internal account ID. Include this table in audit retention and remove expired `AuthSession` and `LoginBucket` rows during routine database maintenance.

The offline password blocklist contains SHA-256 digests of eligible entries (at least 12 characters) in the SecLists RockYou-75 breach subset and 10k common-password snapshot, supplemented with common variants. Refresh from the [RockYou subset](https://github.com/danielmiessler/SecLists/blob/master/Passwords/Leaked-Databases/rockyou-75.txt) and [common-password list](https://github.com/danielmiessler/SecLists/blob/master/Passwords/Common-Credentials/10k-most-common.txt).

## Classroom workflow

1. Open `/admin/classroom`, choose **Create activity**, then select Assignment, Scheduled class or Announcement.
2. Choose grade and medium, add instructions, and set the deadline or class times. Publishing makes it visible immediately to that cohort.
3. Students open `/classroom` to see their work, schedule and announcements. They submit an answer and optionally a shared file URL.
4. Expand an assignment’s submissions to award marks and return feedback. Students see their marks both on the assignment and under **My grades**, alongside quiz history.
5. Use **Download calendar** to import deadlines and classes into a calendar application. The file is a snapshot, not a live subscription.

Assignments allow one hand-in per student. Late work is accepted and labelled late. Published type, cohort and maximum marks cannot change; title, instructions and dates can be edited. Deleting an activity also deletes its submissions after confirmation. File attachments use links; students must grant their teacher access at the file provider. No files are uploaded to this application.

## Verification

```sh
npm run lint
npx tsc --noEmit
npm test
npm run build
```

If the environment cannot run Turbopack workers, `npm run build -- --webpack` builds the same app using Webpack. Google Fonts require network access during builds.

[Integration testing](docs/TESTING.md) covers permissions, cohort privacy, assignment grading, concurrent lesson completion, quiz results and profile changes using an isolated local database.

See the [application review and follow-up priorities](docs/APPLICATION_REVIEW.md) for the scope of this improvement and remaining tuition-management features.
