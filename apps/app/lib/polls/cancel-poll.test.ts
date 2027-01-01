import { beforeEach, describe, expect, it, vi } from "vitest";
import { cancelPoll } from "./cancel-poll";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  updateMany: vi.fn(),
}));

vi.mock("@repo/db", () => ({
  db: {
    $transaction: vi.fn(async (callback) =>
      callback({
        poll: {
          findUnique: mocks.findUnique,
          updateMany: mocks.updateMany,
        },
      }),
    ),
  },
}));

describe("cancelPoll", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findUnique.mockResolvedValue({ hostId: "host-1", status: "OPEN" });
    mocks.updateMany.mockResolvedValue({ count: 1 });
  });

  it("allows the organizer to cancel an open poll", async () => {
    const result = await cancelPoll({
      pollId: "poll-1",
      actorUserId: "host-1",
    });

    expect(result).toEqual({ success: true, alreadyCancelled: false });
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "poll-1", status: "OPEN" },
      data: { status: "CANCELLED", version: { increment: 1 } },
    });
  });

  it("rejects a user who does not own the poll", async () => {
    const result = await cancelPoll({
      pollId: "poll-1",
      actorUserId: "another-user",
    });

    expect(result).toEqual({ success: false, error: "FORBIDDEN" });
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("returns success when the organizer retries an existing cancellation", async () => {
    mocks.findUnique.mockResolvedValueOnce({
      hostId: "host-1",
      status: "CANCELLED",
    });

    const result = await cancelPoll({
      pollId: "poll-1",
      actorUserId: "host-1",
    });

    expect(result).toEqual({ success: true, alreadyCancelled: true });
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("does not cancel a finalized poll", async () => {
    mocks.findUnique.mockResolvedValueOnce({
      hostId: "host-1",
      status: "FINALIZED",
    });

    const result = await cancelPoll({
      pollId: "poll-1",
      actorUserId: "host-1",
    });

    expect(result).toEqual({ success: false, error: "POLL_NOT_OPEN" });
  });

  it("returns POLL_NOT_FOUND when the poll does not exist", async () => {
    mocks.findUnique.mockResolvedValueOnce(null);

    const result = await cancelPoll({
      pollId: "missing",
      actorUserId: "host-1",
    });

    expect(result).toEqual({ success: false, error: "POLL_NOT_FOUND" });
  });

  it("returns POLL_NOT_OPEN when a concurrent update claims the poll first", async () => {
    mocks.updateMany.mockResolvedValueOnce({ count: 0 });

    const result = await cancelPoll({
      pollId: "poll-1",
      actorUserId: "host-1",
    });

    expect(result).toEqual({ success: false, error: "POLL_NOT_OPEN" });
  });
});
