// apps/app/__tests__/poll-action.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { submitPollVotes } from "@/app/actions/poll";
import { db } from "@repo/db";
import { auth } from "@/auth";
import type { Session } from "next-auth";
import { cookies } from "next/headers";

const transactionMocks = vi.hoisted(() => ({
  pollFindUnique: vi.fn().mockResolvedValue({
    status: "OPEN",
    deadlineAt: null,
    candidates: [{ id: "slot-1" }, { id: "slot-2" }],
    slots: [{ id: "slot-1" }, { id: "slot-2" }],
  }),
  participantFindFirst: vi.fn().mockResolvedValue(null),
  participantCreate: vi.fn().mockResolvedValue({ id: "participant-1" }),
  participantUpdate: vi.fn().mockResolvedValue({ id: "participant-1" }),
  participantUpsert: vi.fn().mockResolvedValue({ id: "participant-user-1" }),
  preferenceDeleteMany: vi.fn().mockResolvedValue({ count: 2 }),
  preferenceCreateMany: vi.fn().mockResolvedValue({ count: 2 }),
}));

// Define a type for the transaction client mock
type MockTx = {
  poll: { findUnique: ReturnType<typeof vi.fn> };
  pollParticipant: {
    findFirst: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    upsert: ReturnType<typeof vi.fn>;
  };
  pollPreference: {
    deleteMany: ReturnType<typeof vi.fn>;
    createMany: ReturnType<typeof vi.fn>;
  };
};

// Preserve actual exports (PrismaAdapter, AvailabilityStatus, etc.) and mock db.$transaction strongly
vi.mock("@repo/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/db")>();

  return {
    ...actual,
    db: {
      ...actual.db,
      $transaction: vi.fn(
        async <T>(callback: (tx: MockTx) => Promise<T>): Promise<T> => {
          const mockTx: MockTx = {
            poll: { findUnique: transactionMocks.pollFindUnique },
            pollParticipant: {
              findFirst: transactionMocks.participantFindFirst,
              create: transactionMocks.participantCreate,
              update: transactionMocks.participantUpdate,
              upsert: transactionMocks.participantUpsert,
            },
            pollPreference: {
              deleteMany: transactionMocks.preferenceDeleteMany,
              createMany: transactionMocks.preferenceCreateMany,
            },
          };
          return callback(mockTx);
        },
      ),
    },
  };
});

describe("actions/poll - submitPollVotes()", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should fail validation if participantName is empty or whitespace", async () => {
    const result = await submitPollVotes({
      pollId: "poll-1",
      participantName: "   ",
      votes: [],
    });

    expect(result.success).toBe(false);
    expect(result).toEqual({ success: false, error: "INVALID_SUBMISSION" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects malformed email and empty vote payloads before persistence", async () => {
    const result = await submitPollVotes({
      pollId: "poll-1",
      participantName: "Alex",
      participantEmail: "not-an-email",
      votes: [],
    });

    expect(result).toEqual({
      success: false,
      error: "INVALID_SUBMISSION",
    });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("should execute db transaction successfully when valid votes are provided", async () => {
    const result = await submitPollVotes({
      pollId: "poll-1",
      participantName: "Marcus Wright",
      participantEmail: "marcus@example.com",
      votes: [
        { slotId: "slot-1", status: "YES" },
        { slotId: "slot-2", status: "IF_NEEDED" },
      ],
    });

    expect(result.success).toBe(true);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });

  it("attributes votes to the server-authenticated user", async () => {
    vi.mocked(auth as () => Promise<Session | null>).mockResolvedValueOnce({
      user: { id: "user-1", name: "Marcus Wright" },
      expires: "2099-01-01T00:00:00.000Z",
    });

    const result = await submitPollVotes({
      pollId: "poll-1",
      participantName: "Marcus Wright",
      participantEmail: "marcus@example.com",
      votes: [
        { slotId: "slot-1", status: "YES" },
        { slotId: "slot-2", status: "NO" },
      ],
    });

    expect(result).toEqual({ success: true });
    expect(transactionMocks.participantUpsert).toHaveBeenCalledWith({
      where: { pollId_userId: { pollId: "poll-1", userId: "user-1" } },
      update: expect.objectContaining({
        displayName: "Marcus Wright",
        email: "marcus@example.com",
        responseStatus: "RESPONDED",
      }),
      create: expect.objectContaining({
        pollId: "poll-1",
        userId: "user-1",
        displayName: "Marcus Wright",
        email: "marcus@example.com",
        responseStatus: "RESPONDED",
      }),
      select: { id: true },
    });
    expect(transactionMocks.preferenceCreateMany).toHaveBeenCalledWith({
      data: [
        {
          pollId: "poll-1",
          participantId: "participant-user-1",
          candidateId: "slot-1",
          status: "YES",
        },
        {
          pollId: "poll-1",
          participantId: "participant-user-1",
          candidateId: "slot-2",
          status: "NO",
        },
      ],
    });
  });

  it("rejects candidate IDs that do not belong to the poll", async () => {
    const result = await submitPollVotes({
      pollId: "poll-1",
      participantName: "Alex",
      votes: [
        { slotId: "slot-1", status: "YES" },
        { slotId: "candidate-from-another-poll", status: "NO" },
      ],
    });

    expect(result).toEqual({ success: false, error: "INVALID_SUBMISSION" });
    expect(transactionMocks.preferenceCreateMany).not.toHaveBeenCalled();
  });

  it("rejects responses after a poll is finalized", async () => {
    transactionMocks.pollFindUnique.mockResolvedValueOnce({
      status: "FINALIZED",
      deadlineAt: null,
      candidates: [{ id: "slot-1" }],
      slots: [{ id: "slot-1" }],
    });

    const result = await submitPollVotes({
      pollId: "poll-1",
      participantName: "Alex",
      votes: [{ slotId: "slot-1", status: "YES" }],
    });

    expect(result).toEqual({ success: false, error: "POLL_NOT_OPEN" });
  });

  it("stores only a hash and sets an HttpOnly edit cookie for an anonymous voter", async () => {
    const cookieStore = await cookies();
    vi.mocked(cookieStore.get).mockReturnValueOnce(undefined);

    const result = await submitPollVotes({
      pollId: "poll-1",
      participantName: "Anonymous Alex",
      votes: [
        { slotId: "slot-1", status: "YES" },
        { slotId: "slot-2", status: "IF_NEEDED" },
      ],
    });

    expect(result).toEqual({ success: true });
    expect(transactionMocks.participantCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        pollId: "poll-1",
        displayName: "Anonymous Alex",
        editTokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
      select: { id: true },
    });
    expect(cookieStore.set).toHaveBeenCalledWith(
      "slotsyncro_poll_poll-1",
      expect.any(String),
      expect.objectContaining({ httpOnly: true, sameSite: "lax" }),
    );
  });

  it("should handle unexpected database failures gracefully", async () => {
    // 🟢 Spy on console.error to suppress expected error output in stderr
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    vi.mocked(db.$transaction).mockRejectedValueOnce(
      new Error("Database connection dropped"),
    );

    const result = await submitPollVotes({
      pollId: "poll-1",
      participantName: "Sarah Connor",
      votes: [{ slotId: "slot-1", status: "YES" }],
    });

    expect(result.success).toBe(false);
    expect(result).toEqual({ success: false, error: "DATABASE_ERROR" });
    expect(consoleSpy).toHaveBeenCalledWith(
      "Failed to submit poll votes:",
      expect.any(Error),
    );

    // Restore original console.error implementation
    consoleSpy.mockRestore();
  });
});
