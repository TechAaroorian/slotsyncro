# M2 PostgreSQL integration tests

The ordinary `pnpm --filter app test` suite uses mocks and never connects to PostgreSQL. The separate `pnpm --filter app test:db` suite checks database behavior that mocks cannot prove:

- A `PollPreference` cannot combine a participant from one poll with a candidate from another.
- Concurrent finalization requests create one meeting, finalization record, and scheduling event.
- A concurrent role edit and finalization produce a meeting snapshot consistent with whichever operation won.
- Unauthorized finalization leaves the poll open and creates no meeting.
- Confirmed meeting times, timezone, and participant snapshots survive later source edits.
- Cancellation racing with finalization produces one terminal outcome, never a cancelled poll with a confirmed meeting.

## Test database contract

Use a dedicated, disposable PostgreSQL database or Neon branch with its own `TEST_DATABASE_URL`. The integration configuration refuses to run if that URL is missing or points to the same host and database as the application's `DATABASE_URL` (including Neon's pooled and direct host variants). Tests create uniquely named rows and remove them afterward; a process crash can still leave fixtures, so the database must remain disposable.

For migration replay, start with an empty database, or a disposable branch that includes both schema and Prisma migration-history rows. A Neon **schema-only** branch copies existing tables and enums without their migration-history rows. Applying the baseline to that copy can fail with an “already exists” error. Do not blindly mark migrations as applied. An explicitly approved, test-only reset can rebuild the disposable database from migrations; never reset development or production to fix the test branch.

Apply the committed migrations to that test database once before running tests. In PowerShell, with both variables already available in the process:

```powershell
$previousDatabaseUrl = $env:DATABASE_URL
try {
  $env:DATABASE_URL = $env:TEST_DATABASE_URL
  pnpm --filter db exec prisma migrate status
  pnpm --filter db exec prisma migrate deploy
} finally {
  $env:DATABASE_URL = $previousDatabaseUrl
}

pnpm --filter db db:generate
pnpm --filter app test:db
```

`migrate deploy` applies existing migration files to the selected test database; it does not create a new migration or seed data. The final test command uses `TEST_DATABASE_URL` internally and does not modify the app's `DATABASE_URL`.

Do not point `TEST_DATABASE_URL` at production or at a database containing data you need to retain.

## Findings from the first real PostgreSQL run

The first fixture setup exceeded Prisma's default transaction acquisition/duration budgets. Fixture creation now uses a 10-second acquisition budget and a 20-second transaction duration budget. The poll services use the same bounded budgets through `lib/polls/transaction-options.ts`; this accommodates the observed remote connection latency, but is not a substitute for reducing queries or deploying close to the database.

The original nested meeting/finalization write produced a `PollFinalization_meetingId_fkey` violation on the installed Prisma/Neon stack. Finalization now creates the meeting first and then inserts its link with the returned `meeting.id`, inside the same transaction. The constraints remain enabled, and any failure still rolls back the entire operation. This is an explicit write-order fix, not a claim that nested Prisma writes are generally unsafe.

The participant query now includes `userId: null` explicitly. A negated comparison alone does not select SQL nulls, so the previous filter could omit anonymous guests from meeting snapshots.

Concurrent tests wait for every competing transaction to settle before fixture deletion. Otherwise, an early rejection could trigger cleanup while a second transaction is still running.

No new schema migration is required for these service and test changes.
