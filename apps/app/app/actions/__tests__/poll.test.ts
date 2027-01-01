// apps/app/app/actions/__tests__/poll.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  submitPollVotes,
  createPoll,
  finalizePollAction,
  cancelPollAction,
  updateParticipantRoleAction,
} from "../poll";
import { db } from "@repo/db";
import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { ensurePersonalWorkspace } from "@/lib/workspaces/ensure-personal-workspace";
import { finalizePoll } from "@/lib/polls/finalize-poll";
import { revalidatePath } from "next/cache";
import { cancelPoll } from "@/lib/polls/cancel-poll";
import { updateParticipantRole } from "@/lib/polls/update-participant-role";

// 1. Mock Auth session
vi.mock("@/auth", () => ({
  auth: vi.fn().mockResolvedValue({
    user: { id: "user-host-123", email: "host@example.com" },
  }),
}));

// 2. Mock @repo/db transaction and queries
vi.mock("@repo/db", () => ({
  db: {
    poll: {
      create: vi.fn().mockResolvedValue({
        id: "poll-123",
        slug: "weekly-standup-xyz12",
        title: "Strategy Sync",
      }),
    },
    user: {
      findUnique: vi.fn().mockResolvedValue({ timeZone: "Asia/Kolkata" }),
    },
    $transaction: vi.fn(async (callback) => {
      return callback({
        poll: {
          findUnique: vi.fn().mockResolvedValue({
            status: "OPEN",
            deadlineAt: null,
            candidates: [{ id: "slot-1" }, { id: "slot-2" }],
            slots: [{ id: "slot-1" }, { id: "slot-2" }],
          }),
        },
        pollParticipant: {
          upsert: vi.fn().mockResolvedValue({ id: "participant-1" }),
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: "participant-1" }),
          update: vi.fn().mockResolvedValue({ id: "participant-1" }),
        },
        pollPreference: {
          deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
          createMany: vi.fn().mockResolvedValue({ count: 2 }),
        },
        availability: {
          deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
          createMany: vi.fn().mockResolvedValue({ count: 2 }),
        },
      });
    }),
  },
}));

vi.mock("@/lib/workspaces/ensure-personal-workspace", () => ({
  ensurePersonalWorkspace: vi.fn().mockResolvedValue({
    id: "workspace-123",
  }),
}));

vi.mock("@/lib/polls/finalize-poll", () => ({
  finalizePoll: vi.fn(),
}));

vi.mock("@/lib/polls/cancel-poll", () => ({
  cancelPoll: vi.fn(),
}));

vi.mock("@/lib/polls/update-participant-role", () => ({
  updateParticipantRole: vi.fn(),
}));

// 3. Mock next/navigation redirect
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/en",
  useSearchParams: () => new URLSearchParams(),
}));

describe("actions/poll.ts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("createPoll()", () => {
    it("should return validation errors when form data is invalid", async () => {
      const formData = new FormData();
      formData.append("title", ""); // Invalid: title empty

      const result = await createPoll("en", { errors: {} }, formData);

      expect(result?.errors).toBeDefined();
      expect(db.poll.create).not.toHaveBeenCalled();
    });

    it("should successfully create a poll when valid form data is provided", async () => {
      const formData = new FormData();
      formData.append("title", "Weekly Standup");
      formData.append("description", "Team alignment meeting");
      formData.append("durationMinutes", "45");
      formData.append("deadlineLocal", "2027-08-09T18:00");
      formData.append("candidateLocalStarts", "2027-08-10T09:00");
      formData.append("candidateLocalStarts", "2027-08-11T10:00");

      await createPoll("es", { errors: {} }, formData);

      expect(db.poll.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          title: "Weekly Standup",
          description: "Team alignment meeting",
          hostId: "user-host-123",
          workspaceId: "workspace-123",
          durationMinutes: 45,
          organizerTimeZone: "Asia/Kolkata",
          deadlineAt: new Date("2027-08-09T12:30:00.000Z"),
        }),
      });
      expect(ensurePersonalWorkspace).toHaveBeenCalledWith({
        userId: "user-host-123",
        userName: undefined,
      });
      expect(redirect).toHaveBeenCalledWith(
        "/es/poll/weekly-standup-xyz12",
      );
    });

    it("should use the poll slug fallback and deduplicate valid times", async () => {
      const formData = new FormData();
      // Using characters that get completely stripped by regex to force baseSlug fallback ("poll")
      formData.append("title", "!!!");
      formData.append("durationMinutes", "60");
      formData.append("candidateLocalStarts", "2027-08-10T09:00");
      formData.append("candidateLocalStarts", "2027-08-10T09:00");

      await createPoll("en", { errors: {} }, formData);

      expect(db.poll.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          slug: expect.stringMatching(/^poll-/),
          candidates: { create: [expect.objectContaining({ id: expect.any(String), startAt: expect.any(Date), endAt: expect.any(Date) })] },
          slots: { create: [expect.objectContaining({ id: expect.any(String), startTime: expect.any(Date), endTime: expect.any(Date) })] },
        }),
      });

      const createCall = vi.mocked(db.poll.create).mock.calls.at(-1)?.[0];
      const candidate = createCall?.data.candidates?.create;
      const slot = createCall?.data.slots?.create;
      expect(Array.isArray(candidate) && Array.isArray(slot)).toBe(true);
      if (Array.isArray(candidate) && Array.isArray(slot)) {
        expect(candidate[0].id).toBe(slot[0].id);
        const startAt = new Date(candidate[0].startAt);
        const endAt = new Date(candidate[0].endAt);
        expect(startAt.toISOString()).toBe("2027-08-10T03:30:00.000Z");
        expect(endAt.getTime() - startAt.getTime()).toBe(60 * 60 * 1000);
      }
    });

    // Add inside the describe("submitPollVotes()", ...) block:

    it("should handle empty or whitespace participantEmail (Line 132)", async () => {
      const result = await submitPollVotes({
        pollId: "poll-123",
        participantName: "Alex Mercer",
        participantEmail: "   ", // Whitespace email forces fallback to null
        votes: [
          { slotId: "slot-1", status: "YES" },
          { slotId: "slot-2", status: "NO" },
        ],
      });

      expect(result.success).toBe(true);
    });
  });

  describe("createPoll() - Branch Coverage Tests", () => {
    it("should return unauthorized error when session or user ID is missing (Line 16)", async () => {
      // Mock unauthenticated session
      vi.mocked(auth).mockResolvedValueOnce(
        null as unknown as Awaited<ReturnType<typeof auth>>,
      );
      const formData = new FormData();
      formData.append("title", "Unauthorized Poll");

      const result = await createPoll("en", { errors: {} }, formData);

      expect(result.errors?.formError).toContain(
        "Unauthorized: You must be signed in to create a poll.",
      );
      expect(db.poll.create).not.toHaveBeenCalled();
    });

    it("should handle database error gracefully during poll creation (Lines 83-84)", async () => {
      const consoleSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      // Force db.poll.create to reject
      vi.mocked(db.poll.create).mockRejectedValueOnce(
        new Error("Database connection error"),
      );

      const formData = new FormData();
      formData.append("title", "Failed Poll");
      formData.append("durationMinutes", "60");
      formData.append("candidateLocalStarts", "2027-08-10T09:00");

      const result = await createPoll("en", { errors: {} }, formData);

      expect(result.errors?.formError).toContain(
        "Database error: Failed to create poll. Please try again.",
      );

      consoleSpy.mockRestore();
    });
  });

  describe("submitPollVotes()", () => {
    it("should fail validation if participantName is empty", async () => {
      const result = await submitPollVotes({
        pollId: "poll-123",
        participantName: "   ",
        votes: [],
      });

      expect(result.success).toBe(false);
      expect(result).toEqual({ success: false, error: "INVALID_SUBMISSION" });
    });

    it("should execute database transaction for valid vote submission", async () => {
      const result = await submitPollVotes({
        pollId: "poll-123",
        participantName: "Alex Mercer",
        participantEmail: "alex@example.com",
        votes: [
          { slotId: "slot-1", status: "YES" },
          { slotId: "slot-2", status: "IF_NEEDED" },
        ],
      });

      expect(result.success).toBe(true);
      expect(db.$transaction).toHaveBeenCalled();
    });

    it("should handle database transaction errors gracefully", async () => {
      const consoleSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      vi.mocked(db.$transaction).mockRejectedValueOnce(new Error("DB Error"));

      const result = await submitPollVotes({
        pollId: "poll-123",
        participantName: "Alex Mercer",
        votes: [
          { slotId: "slot-1", status: "YES" },
          { slotId: "slot-2", status: "NO" },
        ],
      });

      expect(result.success).toBe(false);
      expect(result).toEqual({ success: false, error: "DATABASE_ERROR" });
      consoleSpy.mockRestore();
    });
  });

  describe("finalizePollAction()", () => {
    it("requires an authenticated user", async () => {
      vi.mocked(auth).mockResolvedValueOnce(
        null as unknown as Awaited<ReturnType<typeof auth>>,
      );

      const result = await finalizePollAction({
        pollId: "poll-123",
        pollSlug: "weekly-standup-xyz12",
        candidateId: "candidate-1",
        locale: "en",
      });

      expect(result).toEqual({
        success: false,
        error: "UNAUTHENTICATED",
      });
      expect(finalizePoll).not.toHaveBeenCalled();
    });

    it("delegates to the application service and refreshes the public page", async () => {
      vi.mocked(finalizePoll).mockResolvedValueOnce({
        success: true,
        alreadyFinalized: false,
        meeting: {
          id: "meeting-1",
          startAt: new Date("2027-08-10T03:30:00.000Z"),
          endAt: new Date("2027-08-10T04:30:00.000Z"),
          displayTimeZone: "Asia/Kolkata",
        },
      });

      const result = await finalizePollAction({
        pollId: "poll-123",
        pollSlug: "weekly-standup-xyz12",
        candidateId: "candidate-1",
        locale: "es",
      });

      expect(finalizePoll).toHaveBeenCalledWith({
        pollId: "poll-123",
        candidateId: "candidate-1",
        actorUserId: "user-host-123",
      });
      expect(revalidatePath).toHaveBeenCalledWith(
        "/es/poll/weekly-standup-xyz12",
      );
      expect(result).toEqual({
        success: true,
        alreadyFinalized: false,
      });
    });
  });

  describe("cancelPollAction()", () => {
    it("delegates organizer cancellation and refreshes the poll page", async () => {
      vi.mocked(cancelPoll).mockResolvedValueOnce({
        success: true,
        alreadyCancelled: false,
      });

      const result = await cancelPollAction({
        pollId: "poll-123",
        pollSlug: "weekly-standup-xyz12",
        locale: "de",
      });

      expect(cancelPoll).toHaveBeenCalledWith({
        pollId: "poll-123",
        actorUserId: "user-host-123",
      });
      expect(revalidatePath).toHaveBeenCalledWith(
        "/de/poll/weekly-standup-xyz12",
      );
      expect(result).toEqual({
        success: true,
        alreadyCancelled: false,
      });
    });
  });

  describe("updateParticipantRoleAction()", () => {
    it("delegates an organizer role change and refreshes the poll page", async () => {
      vi.mocked(updateParticipantRole).mockResolvedValueOnce({ success: true });

      const result = await updateParticipantRoleAction({
        pollId: "poll-123",
        pollSlug: "weekly-standup-xyz12",
        participantId: "participant-1",
        role: "OPTIONAL",
        locale: "en",
      });

      expect(updateParticipantRole).toHaveBeenCalledWith({
        pollId: "poll-123",
        participantId: "participant-1",
        role: "OPTIONAL",
        actorUserId: "user-host-123",
      });
      expect(revalidatePath).toHaveBeenCalledWith(
        "/en/poll/weekly-standup-xyz12",
      );
      expect(result).toEqual({ success: true });
    });

    it("rejects an invalid participant role before calling the service", async () => {
      const result = await updateParticipantRoleAction({
        pollId: "poll-123",
        pollSlug: "weekly-standup-xyz12",
        participantId: "participant-1",
        role: "HOST" as "REQUIRED",
        locale: "en",
      });

      expect(result).toEqual({
        success: false,
        error: "INVALID_SUBMISSION",
      });
      expect(updateParticipantRole).not.toHaveBeenCalled();
    });
  });
});
