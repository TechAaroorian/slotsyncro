import "server-only";

import { db } from "@repo/db";
import { pollTransactionOptions } from "./transaction-options";

export type UpdateParticipantRoleResult =
  | { success: true }
  | {
      success: false;
      error:
        | "POLL_NOT_FOUND"
        | "PARTICIPANT_NOT_FOUND"
        | "FORBIDDEN"
        | "POLL_NOT_OPEN";
    };

interface UpdateParticipantRoleInput {
  pollId: string;
  participantId: string;
  role: "REQUIRED" | "OPTIONAL";
  actorUserId: string;
}

export async function updateParticipantRole({
  pollId,
  participantId,
  role,
  actorUserId,
}: UpdateParticipantRoleInput): Promise<UpdateParticipantRoleResult> {
  return db.$transaction(async (tx) => {
    const poll = await tx.poll.findUnique({
      where: { id: pollId },
      select: { hostId: true, status: true },
    });

    if (!poll) {
      return { success: false, error: "POLL_NOT_FOUND" };
    }

    if (poll.hostId !== actorUserId) {
      return { success: false, error: "FORBIDDEN" };
    }

    if (poll.status !== "OPEN") {
      return { success: false, error: "POLL_NOT_OPEN" };
    }

    const participant = await tx.pollParticipant.findFirst({
      where: { id: participantId, pollId },
      select: { id: true },
    });

    if (!participant) {
      return { success: false, error: "PARTICIPANT_NOT_FOUND" };
    }

    // Finalization claims the same poll row. This serializes role changes
    // with the meeting snapshot and rejects edits after finalization wins.
    const claimedPoll = await tx.poll.updateMany({
      where: { id: pollId, status: "OPEN" },
      data: { version: { increment: 1 } },
    });

    if (claimedPoll.count === 0) {
      return { success: false, error: "POLL_NOT_OPEN" };
    }

    const updated = await tx.pollParticipant.updateMany({
      where: { id: participantId, pollId },
      data: { role },
    });

    if (updated.count === 0) {
      // A concurrent removal should roll back the poll version change too.
      throw new Error("Participant disappeared while updating its role");
    }

    return { success: true };
  }, pollTransactionOptions);
}
