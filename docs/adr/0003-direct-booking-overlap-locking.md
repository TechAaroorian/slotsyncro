# ADR 0003: Host-Scoped Advisory Locks for Direct Booking Overlap Prevention

## Status

Accepted

## Context

Direct booking previously performed a query-then-insert check (`booking.findFirst` followed by `booking.create`) outside a transaction. Under concurrent submissions for the same host and overlapping time window, both requests could observe no conflict and both succeed (double booking).

In addition, the overlap check did not account for event-type buffers (`bufferBefore`, `bufferAfter`), request retries could create duplicate bookings, and direct bookings did not create shared `Meeting` records alongside poll finalizations.

## Options Considered

1. **Application-level query-then-insert (status quo)**
   - Simple, but vulnerable to TOCTOU race conditions under concurrency.
2. **`SERIALIZABLE` isolation with retry loop**
   - Prevents phantom conflicts, but requires retry plumbing on every client/transaction and can produce false serialization aborts under unrelated writes.
3. **PostgreSQL `EXCLUDE USING gist` with `btree_gist`**
   - Strongest structural guarantee even against ad-hoc SQL writers.
   - However, it requires enabling the `btree_gist` extension, complicates dynamic per-event-type buffer semantics (requiring stored buffered intervals on every row), and does not directly span separate `Booking` and `Meeting` tables without duplication.
4. **Transaction-scoped PostgreSQL advisory lock per host (`pg_advisory_xact_lock`)**
   - Serializes concurrent booking mutations for the same `hostId` using `SELECT pg_advisory_xact_lock(hashtextextended($hostId, 0))` inside the booking transaction.
   - Requires no extra PostgreSQL extensions and works cleanly on Neon serverless PostgreSQL and Prisma.
   - Automatically releases when the transaction commits or rolls back.
   - Supports dynamic buffer intervals (`bufferBefore`, `bufferAfter`) and idempotency checks inside the same critical section.

## Decision

Adopt **transaction-scoped host-scoped advisory locks (`pg_advisory_xact_lock(hashtextextended(hostId, 0))`)** inside the `createDirectBooking` application service transaction, combined with:

- An optional unique `Booking.idempotencyKey` to make retried submissions return the original booking without duplication or duplicate email delivery.
- A unique `Booking.meetingId` linking each direct booking to a shared `Meeting` (`origin = DIRECT_BOOKING`), `MeetingParticipant` rows (`HOST` and `REQUIRED` guest), and a `MeetingEvent` (`type = SCHEDULED`).
- A PostgreSQL `CHECK ("endTime" > "startTime")` constraint on `Booking`.

## Consequences

- Concurrent booking attempts for the same host serialize cleanly inside PostgreSQL; only one overlapping booking can succeed.
- Bookings for *different* hosts do not block each other.
- Direct booking and poll finalization now produce the same `Meeting` lifecycle shape.
- **Trade-off / follow-up:** Any future write path that creates host-blocking bookings or meetings outside `createDirectBooking` must acquire the same host advisory lock key, or M4 can evaluate migrating to a `Meeting`-level `EXCLUDE USING gist` constraint if non-service writers are introduced.
