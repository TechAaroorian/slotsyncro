import { beforeEach, describe, expect, it, vi } from "vitest";
import { updateParticipantRole } from "./update-participant-role";

const mocks = vi.hoisted(() => ({
  pollFindUnique: vi.fn(),
  pollUpdateMany: vi.fn(),
  participantFindFirst: vi.fn(),
  participantUpdateMany: vi.fn(),
}));

vi.mock("@repo/db", () => ({
  db: {
    $transaction: vi.fn(async (callback) =>
      callback({
        poll: {
          findUnique: mocks.pollFindUnique,
          updateMany: mocks.pollUpdateMany,
        },
        pollParticipant: {
          findFirst: mocks.participantFindFirst,
          updateMany: mocks.participantUpdateMany,
        },
      }),
    ),
  },
}));

describe("updateParticipantRole", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pollFindUnique.mockResolvedValue({
      hostId: "host-1",
      status: "OPEN",
    });
    mocks.participantUpdateMany.mockResolvedValue({ count: 1 });
    mocks.participantFindFirst.mockResolvedValue({ id: "participant-1" });
    mocks.pollUpdateMany.mockResolvedValue({ count: 1 });
  });

  it("updates a participant belonging to the organizer's open poll", async () => {
    const result = await updateParticipantRole({
      pollId: "poll-1",
      participantId: "participant-1",
      role: "OPTIONAL",
      actorUserId: "host-1",
    });

    expect(result).toEqual({ success: true });
    expect(mocks.participantUpdateMany).toHaveBeenCalledWith({
      where: { id: "participant-1", pollId: "poll-1" },
      data: { role: "OPTIONAL" },
    });
    expect(mocks.pollUpdateMany).toHaveBeenCalledWith({
      where: { id: "poll-1", status: "OPEN" },
      data: { version: { increment: 1 } },
    });
    expect(mocks.pollUpdateMany.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.participantUpdateMany.mock.invocationCallOrder[0],
    );
  });

  it("rejects a user who does not own the poll", async () => {
    const result = await updateParticipantRole({
      pollId: "poll-1",
      participantId: "participant-1",
      role: "REQUIRED",
      actorUserId: "another-user",
    });

    expect(result).toEqual({ success: false, error: "FORBIDDEN" });
    expect(mocks.participantUpdateMany).not.toHaveBeenCalled();
  });

  it("cannot update a participant through another poll", async () => {
    mocks.participantFindFirst.mockResolvedValueOnce(null);

    const result = await updateParticipantRole({
      pollId: "poll-1",
      participantId: "participant-from-another-poll",
      role: "OPTIONAL",
      actorUserId: "host-1",
    });

    expect(result).toEqual({
      success: false,
      error: "PARTICIPANT_NOT_FOUND",
    });
    expect(mocks.pollUpdateMany).not.toHaveBeenCalled();
  });

  it("rejects a role change if finalization claims the poll first", async () => {
    mocks.pollUpdateMany.mockResolvedValueOnce({ count: 0 });

    const result = await updateParticipantRole({
      pollId: "poll-1",
      participantId: "participant-1",
      role: "OPTIONAL",
      actorUserId: "host-1",
    });

    expect(result).toEqual({ success: false, error: "POLL_NOT_OPEN" });
    expect(mocks.participantUpdateMany).not.toHaveBeenCalled();
  });

  it("does not change roles after the poll closes", async () => {
    mocks.pollFindUnique.mockResolvedValueOnce({
      hostId: "host-1",
      status: "FINALIZED",
    });

    const result = await updateParticipantRole({
      pollId: "poll-1",
      participantId: "participant-1",
      role: "OPTIONAL",
      actorUserId: "host-1",
    });

    expect(result).toEqual({ success: false, error: "POLL_NOT_OPEN" });
    expect(mocks.participantUpdateMany).not.toHaveBeenCalled();
  });
});
