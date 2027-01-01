import { describe, it, expect, vi, beforeEach } from "vitest";
import { db } from "@repo/db";
import { createDirectBooking } from "./create-direct-booking";

const { mockEnsurePersonalWorkspace, mockTx } = vi.hoisted(() => ({
  mockEnsurePersonalWorkspace: vi.fn(),
  mockTx: {
    $executeRaw: vi.fn(),
    booking: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    eventType: {
      findUnique: vi.fn(),
    },
    meeting: {
      create: vi.fn(),
    },
    meetingParticipant: {
      createMany: vi.fn(),
    },
    meetingEvent: {
      create: vi.fn(),
    },
  },
}));

vi.mock("@repo/db", () => ({
  db: {
    booking: {
      findUnique: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/workspaces/ensure-personal-workspace", () => ({
  ensurePersonalWorkspace: mockEnsurePersonalWorkspace,
}));

describe("createDirectBooking", () => {
  const fixedNow = new Date("2026-12-26T10:00:00.000Z");
  const futureStart = new Date("2026-12-27T14:00:00.000Z");

  const baseInput = {
    eventTypeId: "evt_123",
    hostId: "usr_host",
    guestName: "Alice Smith",
    guestEmail: "alice@example.com",
    guestNotes: "  Looking forward to chatting  ",
    guestTimeZone: "America/New_York",
    startTime: futureStart,
    idempotencyKey: "idem_key_1",
    now: fixedNow,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.booking.findUnique).mockResolvedValue(null);
    vi.mocked(db.user.findUnique).mockResolvedValue({
      name: "Test Host",
      username: "testhost",
      email: "host@example.com",
      timeZone: "UTC",
    } as never);
    mockEnsurePersonalWorkspace.mockResolvedValue({ id: "ws_host" });
    vi.mocked(db.$transaction).mockImplementation(async (callback) =>
      callback(mockTx as never),
    );
    mockTx.$executeRaw.mockResolvedValue(1);
    mockTx.booking.findUnique.mockResolvedValue(null);
    mockTx.booking.findFirst.mockResolvedValue(null);
    mockTx.eventType.findUnique.mockResolvedValue({
      duration: 30,
      bufferBefore: 10,
      bufferAfter: 15,
      userId: "usr_host",
      isArchived: false,
      title: "Discovery Call",
    });
    mockTx.meeting.create.mockResolvedValue({ id: "mtg_1" });
    mockTx.meetingParticipant.createMany.mockResolvedValue({ count: 2 });
    mockTx.meetingEvent.create.mockResolvedValue({ id: "mevt_1" });
    mockTx.booking.create.mockResolvedValue({ id: "bk_1" });
  });

  it("rejects an invalid IANA timezone", async () => {
    const result = await createDirectBooking({
      ...baseInput,
      guestTimeZone: "Not/A_Real_Zone",
    });

    expect(result).toEqual({ success: false, error: "INVALID_TIMEZONE" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects past or current time slots", async () => {
    const result = await createDirectBooking({
      ...baseInput,
      startTime: new Date("2026-12-26T10:00:00.000Z"),
    });

    expect(result).toEqual({ success: false, error: "PAST_SLOT" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("returns the existing booking on an idempotent retry without locking", async () => {
    vi.mocked(db.booking.findUnique).mockResolvedValue({
      id: "bk_existing",
      meetingId: "mtg_existing",
      icsUid: "uid-existing@slotsyncro.com",
      startTime: futureStart,
      endTime: new Date("2026-12-27T14:30:00.000Z"),
      eventType: { title: "Discovery Call" },
      host: {
        name: "Test Host",
        username: "testhost",
        email: "host@example.com",
      },
    } as never);

    const result = await createDirectBooking(baseInput);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.alreadyBooked).toBe(true);
      expect(result.booking.bookingId).toBe("bk_existing");
      expect(result.booking.meetingId).toBe("mtg_existing");
    }
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("acquires a host advisory lock and checks conflicts using buffers", async () => {
    mockTx.booking.findFirst.mockResolvedValue({ id: "bk_conflict" });

    const result = await createDirectBooking(baseInput);

    expect(result).toEqual({ success: false, error: "SLOT_CONFLICT" });
    expect(mockTx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(mockTx.booking.findFirst).toHaveBeenCalledWith({
      where: {
        hostId: "usr_host",
        status: { in: ["PENDING", "ACCEPTED"] },
        AND: [
          { startTime: { lt: new Date("2026-12-27T14:45:00.000Z") } },
          { endTime: { gt: new Date("2026-12-27T13:50:00.000Z") } },
        ],
      },
      select: { id: true },
    });
    expect(mockTx.meeting.create).not.toHaveBeenCalled();
  });

  it("returns EVENT_UNAVAILABLE when the event type is archived or owned by another host", async () => {
    mockTx.eventType.findUnique.mockResolvedValue({
      duration: 30,
      bufferBefore: 0,
      bufferAfter: 0,
      userId: "someone_else",
      isArchived: false,
      title: "Other Call",
    });

    const result = await createDirectBooking(baseInput);

    expect(result).toEqual({ success: false, error: "EVENT_UNAVAILABLE" });
    expect(mockTx.meeting.create).not.toHaveBeenCalled();
  });

  it("creates Meeting, MeetingParticipants, MeetingEvent, and linked Booking atomically", async () => {
    const result = await createDirectBooking(baseInput);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.alreadyBooked).toBe(false);
      expect(result.booking.bookingId).toBe("bk_1");
      expect(result.booking.meetingId).toBe("mtg_1");
    }

    expect(mockTx.meeting.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workspaceId: "ws_host",
        origin: "DIRECT_BOOKING",
        status: "CONFIRMED",
        titleSnapshot: "Discovery Call with Test Host",
        descriptionSnapshot: "Looking forward to chatting",
        startAt: futureStart,
        endAt: new Date("2026-12-27T14:30:00.000Z"),
        displayTimeZone: "UTC",
      }),
      select: { id: true },
    });

    expect(mockTx.meetingParticipant.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          meetingId: "mtg_1",
          userId: "usr_host",
          role: "HOST",
        }),
        expect.objectContaining({
          meetingId: "mtg_1",
          role: "REQUIRED",
          displayNameSnapshot: "Alice Smith",
          emailSnapshot: "alice@example.com",
        }),
      ],
    });

    expect(mockTx.meetingEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        meetingId: "mtg_1",
        type: "SCHEDULED",
      }),
    });

    expect(mockTx.booking.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        idempotencyKey: "idem_key_1",
        meetingId: "mtg_1",
        guestNotes: "Looking forward to chatting",
      }),
      select: { id: true },
    });
  });

  it("recovers from a concurrent P2002 idempotency collision by returning the existing booking", async () => {
    vi.mocked(db.$transaction).mockRejectedValue({ code: "P2002" });
    vi.mocked(db.booking.findUnique)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "bk_winner",
        meetingId: "mtg_winner",
        icsUid: "uid-winner@slotsyncro.com",
        startTime: futureStart,
        endTime: new Date("2026-12-27T14:30:00.000Z"),
        eventType: { title: "Discovery Call" },
        host: {
          name: "Test Host",
          username: "testhost",
          email: "host@example.com",
        },
      } as never);

    const result = await createDirectBooking(baseInput);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.alreadyBooked).toBe(true);
      expect(result.booking.bookingId).toBe("bk_winner");
    }
  });

  it("returns EVENT_UNAVAILABLE when the host does not exist", async () => {
    vi.mocked(db.user.findUnique).mockResolvedValue(null);

    const result = await createDirectBooking(baseInput);

    expect(result).toEqual({ success: false, error: "EVENT_UNAVAILABLE" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("returns existing booking found inside the transaction after acquiring the host lock", async () => {
    mockTx.booking.findUnique.mockResolvedValue({
      id: "bk_in_tx",
      meetingId: "mtg_in_tx",
      icsUid: null,
      startTime: futureStart,
      endTime: new Date("2026-12-27T14:30:00.000Z"),
      eventType: { title: "Discovery Call" },
      host: { name: null, username: null, email: null },
    });

    const result = await createDirectBooking(baseInput);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.alreadyBooked).toBe(true);
      expect(result.booking.bookingId).toBe("bk_in_tx");
      expect(result.booking.icsUid).toBe("bk_in_tx@slotsyncro.com");
      expect(result.booking.hostName).toBe("Host");
    }
    expect(mockTx.meeting.create).not.toHaveBeenCalled();
  });

  it("rethrows non-unique database errors and unrecoverable P2002 errors", async () => {
    vi.mocked(db.$transaction).mockRejectedValueOnce(new Error("Connection lost"));
    await expect(createDirectBooking(baseInput)).rejects.toThrow("Connection lost");

    vi.mocked(db.$transaction).mockRejectedValueOnce("non-object error");
    await expect(createDirectBooking(baseInput)).rejects.toBe("non-object error");

    vi.mocked(db.$transaction).mockRejectedValueOnce({ code: "P2002" });
    vi.mocked(db.booking.findUnique).mockResolvedValue(null);
    await expect(createDirectBooking(baseInput)).rejects.toEqual({
      code: "P2002",
    });
  });

  it("creates a booking without idempotencyKey using fallback host display fields", async () => {
    vi.mocked(db.user.findUnique).mockResolvedValue({
      name: null,
      username: null,
      email: null,
      timeZone: "",
    } as never);

    const result = await createDirectBooking({
      ...baseInput,
      idempotencyKey: "   ",
      guestNotes: undefined,
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.booking.hostName).toBe("Host");
    }
    expect(mockTx.booking.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        idempotencyKey: null,
        guestNotes: null,
      }),
      select: { id: true },
    });
  });
});
