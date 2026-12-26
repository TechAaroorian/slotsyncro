import "server-only";

import { db } from "@repo/db";
import { pollTransactionOptions } from "./transaction-options";

export type CancelPollResult =
  | { success: true; alreadyCancelled: boolean }
  | {
      success: false;
      error: "POLL_NOT_FOUND" | "FORBIDDEN" | "POLL_NOT_OPEN";
    };

export async function cancelPoll({
  pollId,
  actorUserId,
}: {
  pollId: string;
  actorUserId: string;
}): Promise<CancelPollResult> {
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

    if (poll.status === "CANCELLED") {
      return { success: true, alreadyCancelled: true };
    }

    if (poll.status !== "OPEN") {
      return { success: false, error: "POLL_NOT_OPEN" };
    }

    const cancelled = await tx.poll.updateMany({
      where: { id: pollId, status: "OPEN" },
      data: { status: "CANCELLED", version: { increment: 1 } },
    });

    if (cancelled.count === 0) {
      return { success: false, error: "POLL_NOT_OPEN" };
    }

    return { success: true, alreadyCancelled: false };
  }, pollTransactionOptions);
}
