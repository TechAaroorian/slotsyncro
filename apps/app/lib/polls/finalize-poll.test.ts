import { beforeEach, describe, expect, it, vi } from "vitest";
import { finalizePoll } from "./finalize-poll";

const mocks = vi.hoisted(() => ({
  finalizationFindUnique: vi.fn(),
  finalizationCreate: vi.fn(),
  pollFindUnique: vi.fn(),
  pollUpdateMany: vi.fn(),
  participantFindMany: vi.fn(),
  meetingCreate: vi.fn(),
}));

vi.mock("@repo/db", () => ({
  db: {
    $transaction: vi.fn(async (callback) =>
      callback({
        pollFinalization: { findUnique: mocks.finalizationFindUnique, create: mocks.finalizationCreate },
        poll: {
          findUnique: mocks.pollFindUnique,
          updateMany: mocks.pollUpdateMany,
        },
        pollParticipant: { findMany: mocks.participantFindMany },
        meeting: { create: mocks.meetingCreate },
      }),
    ),
  },
}));

const selectedMeeting = {
  id: "meeting-1",
  startAt: new Date("2026-10-01T09:00:00.000Z"),
  endAt: new Date("2026-10-01T10:00:00.000Z"),
  displayTimeZone: "Asia/Kolkata",
};

const openPoll = {
  id: "poll-1",
  hostId: "host-1",
  workspaceId: "workspace-1",
  status: "OPEN",
  title: "Design review",
  description: "Review the new scheduling flow",
  organizerTimeZone: "Asia/Kolkata",
  host: { name: "Host User", email: "host@example.com" },
  candidates: [
    {
      id: "candidate-1",
      startAt: selectedMeeting.startAt,
      endAt: selectedMeeting.endAt,
    },
  ],
};

const participant = {
  id: "participant-1",
  userId: null,
  displayName: "Guest User",
  email: "guest@example.com",
  role: "REQUIRED",
};

describe("finalizePoll", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.finalizationFindUnique.mockResolvedValue(null);
    mocks.pollFindUnique.mockResolvedValue(openPoll);
    mocks.pollUpdateMany.mockResolvedValue({ count: 1 });
    mocks.participantFindMany.mockResolvedValue([participant]);
    mocks.meetingCreate.mockResolvedValue(selectedMeeting);
  });

  it("creates one confirmed meeting with participant snapshots and an audit event", async () => {
    const result = await finalizePoll({
      pollId: "poll-1",
      candidateId: "candidate-1",
      actorUserId: "host-1",
    });

    expect(result).toEqual({
      success: true,
      meeting: selectedMeeting,
      alreadyFinalized: false,
    });
    expect(mocks.pollUpdateMany).toHaveBeenCalledWith({
      where: { id: "poll-1", status: "OPEN" },
      data: { status: "FINALIZED", version: { increment: 1 } },
    });
    expect(mocks.participantFindMany).toHaveBeenCalledWith({
      where: { pollId: "poll-1", OR: [{ userId: null }, { userId: { not: "host-1" } }] },
      select: {
        id: true,
        userId: true,
        displayName: true,
        email: true,
        role: true,
      },
    });
    expect(mocks.pollUpdateMany.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.participantFindMany.mock.invocationCallOrder[0],
    );
    expect(mocks.meetingCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workspaceId: "workspace-1",
        origin: "POLL",
        status: "CONFIRMED",
        titleSnapshot: "Design review",
        startAt: selectedMeeting.startAt,
        endAt: selectedMeeting.endAt,
        displayTimeZone: "Asia/Kolkata",
        participants: {
          create: [
            expect.objectContaining({
              userId: "host-1",
              role: "HOST",
              displayNameSnapshot: "Host User",
            }),
            expect.objectContaining({
              pollParticipantId: "participant-1",
              role: "REQUIRED",
              displayNameSnapshot: "Guest User",
            }),
          ],
        },
        events: {
          create: expect.objectContaining({
            type: "SCHEDULED",
            actorUserId: "host-1",
          }),
        },
      }),
      select: {
        id: true,
        startAt: true,
        endAt: true,
        displayTimeZone: true,
      },
    });
    expect(mocks.finalizationCreate).toHaveBeenCalledWith({
      data: {
        pollId: "poll-1", candidateId: "candidate-1",
        meetingId: "meeting-1", finalizedByUserId: "host-1",
      },
    });
    expect(mocks.meetingCreate.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.finalizationCreate.mock.invocationCallOrder[0],
    );
  });

  it("rejects a signed-in user who does not own the poll", async () => {
    const result = await finalizePoll({
      pollId: "poll-1",
      candidateId: "candidate-1",
      actorUserId: "another-user",
    });

    expect(result).toEqual({ success: false, error: "FORBIDDEN" });
    expect(mocks.pollUpdateMany).not.toHaveBeenCalled();
    expect(mocks.meetingCreate).not.toHaveBeenCalled();
  });

  it("rejects a candidate that does not belong to the poll", async () => {
    mocks.pollFindUnique.mockResolvedValueOnce({
      ...openPoll,
      candidates: [],
    });

    const result = await finalizePoll({
      pollId: "poll-1",
      candidateId: "candidate-from-another-poll",
      actorUserId: "host-1",
    });

    expect(result).toEqual({
      success: false,
      error: "CANDIDATE_NOT_FOUND",
    });
    expect(mocks.meetingCreate).not.toHaveBeenCalled();
  });

  it("returns the existing meeting when the poll was already finalized", async () => {
    mocks.finalizationFindUnique.mockResolvedValueOnce({
      meeting: selectedMeeting,
    });

    const result = await finalizePoll({
      pollId: "poll-1",
      candidateId: "candidate-1",
      actorUserId: "host-1",
    });

    expect(result).toEqual({
      success: true,
      meeting: selectedMeeting,
      alreadyFinalized: true,
    });
    expect(mocks.pollFindUnique).toHaveBeenCalledTimes(1);
    expect(mocks.meetingCreate).not.toHaveBeenCalled();
  });

  it("returns the concurrent winner when another request claims the poll first", async () => {
    mocks.finalizationFindUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ meeting: selectedMeeting });
    mocks.pollUpdateMany.mockResolvedValueOnce({ count: 0 });

    const result = await finalizePoll({
      pollId: "poll-1",
      candidateId: "candidate-1",
      actorUserId: "host-1",
    });

    expect(result).toEqual({
      success: true,
      meeting: selectedMeeting,
      alreadyFinalized: true,
    });
    expect(mocks.meetingCreate).not.toHaveBeenCalled();
  });

  it("returns POLL_NOT_FOUND when the poll does not exist", async () => {
    mocks.pollFindUnique.mockResolvedValueOnce(null);

    const result = await finalizePoll({
      pollId: "missing",
      candidateId: "candidate-1",
      actorUserId: "host-1",
    });

    expect(result).toEqual({ success: false, error: "POLL_NOT_FOUND" });
  });

  it("returns WORKSPACE_REQUIRED when the poll has no workspace", async () => {
    mocks.pollFindUnique.mockResolvedValueOnce({
      ...openPoll,
      workspaceId: null,
    });

    const result = await finalizePoll({
      pollId: "poll-1",
      candidateId: "candidate-1",
      actorUserId: "host-1",
    });

    expect(result).toEqual({ success: false, error: "WORKSPACE_REQUIRED" });
  });

  it("returns POLL_NOT_OPEN when the poll is not open or lost a race without finalization", async () => {
    mocks.pollFindUnique.mockResolvedValueOnce({
      ...openPoll,
      status: "CANCELLED",
    });
    expect(
      await finalizePoll({
        pollId: "poll-1",
        candidateId: "candidate-1",
        actorUserId: "host-1",
      }),
    ).toEqual({ success: false, error: "POLL_NOT_OPEN" });

    mocks.finalizationFindUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    mocks.pollUpdateMany.mockResolvedValueOnce({ count: 0 });
    expect(
      await finalizePoll({
        pollId: "poll-1",
        candidateId: "candidate-1",
        actorUserId: "host-1",
      }),
    ).toEqual({ success: false, error: "POLL_NOT_OPEN" });
  });
});
