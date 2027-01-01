import "server-only";

import { db } from "@repo/db";
import { pollTransactionOptions } from "./transaction-options";

export type FinalizePollResult =
  | {
      success: true;
      meeting: {
        id: string;
        startAt: Date;
        endAt: Date;
        displayTimeZone: string;
      };
      alreadyFinalized: boolean;
    }
  | {
      success: false;
      error:
        | "POLL_NOT_FOUND"
        | "FORBIDDEN"
        | "POLL_NOT_OPEN"
        | "CANDIDATE_NOT_FOUND"
        | "WORKSPACE_REQUIRED";
    };

interface FinalizePollInput {
  pollId: string;
  candidateId: string;
  actorUserId: string;
}

const meetingSelection = {
  id: true,
  startAt: true,
  endAt: true,
  displayTimeZone: true,
} as const;

export async function finalizePoll({
  pollId,
  candidateId,
  actorUserId,
}: FinalizePollInput): Promise<FinalizePollResult> {
  return db.$transaction(async (tx) => {
    const poll = await tx.poll.findUnique({
      where: { id: pollId },
      select: {
        id: true,
        hostId: true,
        workspaceId: true,
        status: true,
        title: true,
        description: true,
        organizerTimeZone: true,
        host: { select: { name: true, email: true } },
        candidates: {
          where: { id: candidateId },
          select: { id: true, startAt: true, endAt: true },
        },
      },
    });

    if (!poll) {
      return { success: false, error: "POLL_NOT_FOUND" };
    }

    if (poll.hostId !== actorUserId) {
      return { success: false, error: "FORBIDDEN" };
    }

    const existingFinalization = await tx.pollFinalization.findUnique({
      where: { pollId },
      select: { meeting: { select: meetingSelection } },
    });

    if (existingFinalization) {
      return {
        success: true,
        meeting: existingFinalization.meeting,
        alreadyFinalized: true,
      };
    }

    if (!poll.workspaceId) {
      return { success: false, error: "WORKSPACE_REQUIRED" };
    }

    const candidate = poll.candidates[0];
    if (!candidate) {
      return { success: false, error: "CANDIDATE_NOT_FOUND" };
    }

    if (poll.status !== "OPEN") {
      return { success: false, error: "POLL_NOT_OPEN" };
    }

    // This is the concurrency gate. PostgreSQL locks the matching poll row;
    // after one transaction changes the status, a competing update matches 0.
    const claimedPoll = await tx.poll.updateMany({
      where: { id: poll.id, status: "OPEN" },
      data: { status: "FINALIZED", version: { increment: 1 } },
    });

    if (claimedPoll.count === 0) {
      const concurrentFinalization = await tx.pollFinalization.findUnique({
        where: { pollId },
        select: { meeting: { select: meetingSelection } },
      });

      if (concurrentFinalization) {
        return {
          success: true,
          meeting: concurrentFinalization.meeting,
          alreadyFinalized: true,
        };
      }

      return { success: false, error: "POLL_NOT_OPEN" };
    }

    // Read roles after claiming the poll. A concurrent role edit must finish
    // first or fail, so meeting participants receive the final committed roles.
    const participants = await tx.pollParticipant.findMany({
      where: { pollId, OR: [{ userId: null }, { userId: { not: actorUserId } }] },
      select: {
        id: true,
        userId: true,
        displayName: true,
        email: true,
        role: true,
      },
    });

    const meeting = await tx.meeting.create({
      data: {
        workspaceId: poll.workspaceId,
        origin: "POLL",
        status: "CONFIRMED",
        titleSnapshot: poll.title,
        descriptionSnapshot: poll.description,
        startAt: candidate.startAt,
        endAt: candidate.endAt,
        displayTimeZone: poll.organizerTimeZone,
        participants: {
          create: [
            {
              userId: actorUserId,
              role: "HOST",
              displayNameSnapshot: poll.host.name ?? "Organizer",
              emailSnapshot: poll.host.email,
            },
            ...participants.map((participant) => ({
              pollParticipantId: participant.id,
              userId: participant.userId,
              role: participant.role,
              displayNameSnapshot: participant.displayName,
              emailSnapshot: participant.email,
            })),
          ],
        },
        events: {
          create: {
            type: "SCHEDULED",
            actorUserId,
            metadata: {
              source: "POLL_FINALIZATION",
              pollId: poll.id,
              candidateId: candidate.id,
            },
          },
        },
      },
      select: meetingSelection,
    });

    // Insert the link only after its referenced meeting exists. Both writes
    // remain in this transaction, so a failed link rolls back the meeting too.
    await tx.pollFinalization.create({
      data: {
        pollId: poll.id,
        candidateId: candidate.id,
        meetingId: meeting.id,
        finalizedByUserId: actorUserId,
      },
    });

    return { success: true, meeting, alreadyFinalized: false };
  }, pollTransactionOptions);
}
