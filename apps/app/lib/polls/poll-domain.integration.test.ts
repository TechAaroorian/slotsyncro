import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@repo/db";
import { finalizePoll } from "./finalize-poll";
import { cancelPoll } from "./cancel-poll";
import { updateParticipantRole } from "./update-participant-role";

async function createFixture() {
  const suffix = randomUUID();
  const startAt = new Date("2027-10-01T09:00:00.000Z");
  const endAt = new Date("2027-10-01T10:00:00.000Z");

  return db.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: { name: "Integration Host", email: `host-${suffix}@example.test` },
    });
    const workspace = await tx.workspace.create({
      data: {
        name: "Integration workspace",
        personalOwnerUserId: user.id,
        memberships: { create: { userId: user.id, role: "OWNER" } },
      },
    });

    const pollA = await tx.poll.create({
      data: {
        title: "Integration poll A",
        slug: `integration-a-${suffix}`,
        hostId: user.id,
        workspaceId: workspace.id,
        candidates: { create: { startAt, endAt } },
      },
      select: { id: true, candidates: { select: { id: true } } },
    });
    const pollB = await tx.poll.create({
      data: {
        title: "Integration poll B",
        slug: `integration-b-${suffix}`,
        hostId: user.id,
        workspaceId: workspace.id,
        candidates: { create: { startAt, endAt } },
      },
      select: { id: true, candidates: { select: { id: true } } },
    });
    const participant = await tx.pollParticipant.create({
      data: {
        pollId: pollA.id,
        displayName: "Integration Guest",
        email: `guest-${suffix}@example.test`,
        role: "REQUIRED",
        responseStatus: "RESPONDED",
        respondedAt: new Date(),
      },
    });
    await tx.pollPreference.create({
      data: {
        pollId: pollA.id,
        participantId: participant.id,
        candidateId: pollA.candidates[0].id,
        status: "YES",
      },
    });

    return {
      userId: user.id,
      workspaceId: workspace.id,
      pollAId: pollA.id,
      pollBId: pollB.id,
      candidateAId: pollA.candidates[0].id,
      candidateBId: pollB.candidates[0].id,
      participantId: participant.id,
    };
  }, { maxWait: 10_000, timeout: 20_000 });
}

type Fixture = Awaited<ReturnType<typeof createFixture>>;

// Promise.all rejects early. Wait for every transaction before cleanup so a
// still-running competitor never races with fixture deletion after a failure.
async function settleTransactions<T extends readonly unknown[]>(
  operations: { [K in keyof T]: Promise<T[K]> },
): Promise<T> {
  const outcomes = await Promise.allSettled(operations);
  return outcomes.map((outcome) => {
    if (outcome.status === "rejected") throw outcome.reason;
    return outcome.value;
  }) as unknown as T;
}

async function removeFixture(fixture: Fixture) {
  await db.pollFinalization.deleteMany({
    where: { pollId: { in: [fixture.pollAId, fixture.pollBId] } },
  });
  await db.meeting.deleteMany({ where: { workspaceId: fixture.workspaceId } });
  await db.poll.deleteMany({
    where: { id: { in: [fixture.pollAId, fixture.pollBId] } },
  });
  await db.workspace.delete({ where: { id: fixture.workspaceId } });
  await db.user.delete({ where: { id: fixture.userId } });
}

describe("M2 PostgreSQL guarantees", () => {
  afterAll(async () => {
    await db.$disconnect();
  });

  it("rejects a preference linking a participant to another poll's candidate", async () => {
    const fixture = await createFixture();
    try {
      await expect(
        db.pollPreference.create({
          data: {
            pollId: fixture.pollAId,
            participantId: fixture.participantId,
            candidateId: fixture.candidateBId,
            status: "YES",
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });

      expect(
        await db.pollPreference.count({
          where: { participantId: fixture.participantId },
        }),
      ).toBe(1);
    } finally {
      await removeFixture(fixture);
    }
  });

  it("makes simultaneous finalization requests converge on one meeting", async () => {
    const fixture = await createFixture();
    try {
      const input = {
        pollId: fixture.pollAId,
        candidateId: fixture.candidateAId,
        actorUserId: fixture.userId,
      };
      const results = await settleTransactions([finalizePoll(input), finalizePoll(input)]);

      expect(results.every((result) => result.success)).toBe(true);
      expect(await db.pollFinalization.count({ where: { pollId: fixture.pollAId } })).toBe(1);
      expect(await db.meeting.count({ where: { workspaceId: fixture.workspaceId } })).toBe(1);
      expect(await db.meetingEvent.count({
        where: { meeting: { workspaceId: fixture.workspaceId } },
      })).toBe(1);

      const participantSnapshot = await db.meetingParticipant.findFirstOrThrow({
        where: { pollParticipantId: fixture.participantId },
      });
      expect(participantSnapshot.role).toBe("REQUIRED");
    } finally {
      await removeFixture(fixture);
    }
  });

  it("keeps the meeting snapshot consistent with a simultaneous role edit", async () => {
    const fixture = await createFixture();
    try {
      const [roleResult, finalizationResult] = await settleTransactions([
        updateParticipantRole({
          pollId: fixture.pollAId,
          participantId: fixture.participantId,
          role: "OPTIONAL",
          actorUserId: fixture.userId,
        }),
        finalizePoll({
          pollId: fixture.pollAId,
          candidateId: fixture.candidateAId,
          actorUserId: fixture.userId,
        }),
      ]);

      expect(finalizationResult.success).toBe(true);
      const participantSnapshot = await db.meetingParticipant.findFirstOrThrow({
        where: { pollParticipantId: fixture.participantId },
      });
      expect(participantSnapshot.role).toBe(
        roleResult.success ? "OPTIONAL" : "REQUIRED",
      );
      if (!roleResult.success) {
        expect(roleResult.error).toBe("POLL_NOT_OPEN");
      }
    } finally {
      await removeFixture(fixture);
    }
  });

  it("rejects unauthorized finalization without changing the poll", async () => {
    const fixture = await createFixture();
    try {
      const result = await finalizePoll({
        pollId: fixture.pollAId,
        candidateId: fixture.candidateAId,
        actorUserId: randomUUID(),
      });

      expect(result).toEqual({ success: false, error: "FORBIDDEN" });
      const poll = await db.poll.findUniqueOrThrow({
        where: { id: fixture.pollAId },
      });
      expect(poll.status).toBe("OPEN");
      expect(await db.meeting.count({ where: { workspaceId: fixture.workspaceId } })).toBe(0);
      expect(await db.pollFinalization.count({ where: { pollId: fixture.pollAId } })).toBe(0);
    } finally {
      await removeFixture(fixture);
    }
  });

  it("preserves the confirmed interval and identity snapshots after source edits", async () => {
    const fixture = await createFixture();
    try {
      await db.poll.update({
        where: { id: fixture.pollAId },
        data: { description: "Original description", organizerTimeZone: "Asia/Kolkata" },
      });
      const result = await finalizePoll({
        pollId: fixture.pollAId,
        candidateId: fixture.candidateAId,
        actorUserId: fixture.userId,
      });
      expect(result.success).toBe(true);
      if (!result.success) throw new Error("Fixture finalization failed");

      // Deliberately edit source records to prove the confirmation is a snapshot,
      // not a live reference to mutable poll and participant details.
      await db.poll.update({
        where: { id: fixture.pollAId },
        data: { title: "Edited title", description: "Edited description" },
      });
      await db.pollParticipant.update({
        where: { id: fixture.participantId },
        data: { displayName: "Edited guest" },
      });
      const meeting = await db.meeting.findUniqueOrThrow({
        where: { id: result.meeting.id },
        include: { participants: true },
      });
      expect(meeting).toMatchObject({
        titleSnapshot: "Integration poll A",
        descriptionSnapshot: "Original description",
        displayTimeZone: "Asia/Kolkata",
        startAt: new Date("2027-10-01T09:00:00.000Z"),
        endAt: new Date("2027-10-01T10:00:00.000Z"),
      });
      expect(meeting.participants).toHaveLength(2);
      expect(meeting.participants).toEqual(expect.arrayContaining([
        expect.objectContaining({ userId: fixture.userId, role: "HOST" }),
        expect.objectContaining({
          pollParticipantId: fixture.participantId,
          displayNameSnapshot: "Integration Guest",
          role: "REQUIRED",
        }),
      ]));
    } finally {
      await removeFixture(fixture);
    }
  });

  it("allows only one terminal outcome when cancellation races with finalization", async () => {
    const fixture = await createFixture();
    try {
      // Settle both operations before fixture cleanup, even if one throws.
      const outcomes = await Promise.allSettled([
        cancelPoll({ pollId: fixture.pollAId, actorUserId: fixture.userId }),
        finalizePoll({
          pollId: fixture.pollAId,
          candidateId: fixture.candidateAId,
          actorUserId: fixture.userId,
        }),
      ]);
      const results = outcomes.map((outcome) => {
        if (outcome.status === "rejected") throw outcome.reason;
        return outcome.value;
      });
      expect(results.filter((result) => result.success)).toHaveLength(1);
      expect(results.find((result) => !result.success)).toMatchObject({
        success: false, error: "POLL_NOT_OPEN",
      });
      const poll = await db.poll.findUniqueOrThrow({ where: { id: fixture.pollAId } });
      expect(poll.status).toBe(results[0].success ? "CANCELLED" : "FINALIZED");
      const expectedMeetings = results[1].success ? 1 : 0;
      expect(await db.meeting.count({ where: { workspaceId: fixture.workspaceId } })).toBe(expectedMeetings);
      expect(await db.pollFinalization.count({ where: { pollId: fixture.pollAId } })).toBe(expectedMeetings);
      expect(await db.meetingEvent.count({
        where: { meeting: { workspaceId: fixture.workspaceId } },
      })).toBe(expectedMeetings);
    } finally {
      await removeFixture(fixture);
    }
  });
});
