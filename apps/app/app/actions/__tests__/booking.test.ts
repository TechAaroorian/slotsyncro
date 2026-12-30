import { describe, it, expect, vi, beforeEach } from "vitest";
import { createBooking } from "../booking";

const { mockEmailSend, mockCreateDirectBooking } = vi.hoisted(() => ({
  mockEmailSend: vi.fn(),
  mockCreateDirectBooking: vi.fn(),
}));

vi.mock("resend", () => ({
  Resend: class MockResend {
    emails = { send: mockEmailSend };
  },
}));

vi.mock("@/lib/bookings/create-direct-booking", () => ({
  createDirectBooking: mockCreateDirectBooking,
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

describe("createBooking Server Action", () => {
  const validPayload = {
    eventTypeId: "evt_123",
    hostId: "usr_host",
    guestName: "Alice Smith",
    guestEmail: "alice@example.com",
    guestNotes: "Looking forward to our chat",
    guestTimeZone: "America/New_York",
    startTime: "2027-01-15T10:00:00.000Z",
    idempotencyKey: "idem_123",
  };

  const createdSummary = {
    bookingId: "bk_new_789",
    meetingId: "mtg_new_789",
    icsUid: "uid-789@slotsyncro.com",
    startAt: new Date("2027-01-15T10:00:00.000Z"),
    endAt: new Date("2027-01-15T10:30:00.000Z"),
    eventTitle: "Discovery Call",
    hostName: "Test Host",
    hostEmail: "host@example.com",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.RESEND_API_KEY = "re_test_key";
    mockEmailSend.mockResolvedValue({
      data: { id: "email_123" },
      error: null,
    });
  });

  it("fails validation when required fields are missing or invalid", async () => {
    const response = await createBooking({
      ...validPayload,
      guestEmail: "invalid-email",
    });

    expect(response.success).toBe(false);
    if (!response.success) {
      expect(response.fieldErrors?.guestEmail).toBeDefined();
    }
    expect(mockCreateDirectBooking).not.toHaveBeenCalled();
  });

  it("fails validation when timezone is not a valid IANA timezone", async () => {
    const response = await createBooking({
      ...validPayload,
      guestTimeZone: "Invalid/Zone",
    });

    expect(response.success).toBe(false);
    if (!response.success) {
      expect(response.fieldErrors?.guestTimeZone).toBeDefined();
    }
    expect(mockCreateDirectBooking).not.toHaveBeenCalled();
  });

  it("maps EVENT_UNAVAILABLE from the booking service", async () => {
    mockCreateDirectBooking.mockResolvedValue({
      success: false,
      error: "EVENT_UNAVAILABLE",
    });

    const response = await createBooking(validPayload);
    expect(response.success).toBe(false);
    if (!response.success) {
      expect(response.error).toContain("no longer active");
    }
  });

  it("maps SLOT_CONFLICT from the booking service", async () => {
    mockCreateDirectBooking.mockResolvedValue({
      success: false,
      error: "SLOT_CONFLICT",
    });

    const response = await createBooking(validPayload);
    expect(response.success).toBe(false);
    if (!response.success) {
      expect(response.error).toContain("just booked by someone else");
    }
  });

  it("creates booking, returns meetingId, and sends confirmation email", async () => {
    mockCreateDirectBooking.mockResolvedValue({
      success: true,
      alreadyBooked: false,
      booking: createdSummary,
    });

    const response = await createBooking(validPayload);
    expect(response.success).toBe(true);
    if (response.success) {
      expect(response.bookingId).toBe("bk_new_789");
      expect(response.meetingId).toBe("mtg_new_789");
      expect(response.alreadyBooked).toBe(false);
      expect(response.emailDelivery).toEqual({
        status: "SENT",
        recipient: "alice@example.com",
      });
    }
    expect(mockEmailSend).toHaveBeenCalledTimes(1);
  });

  it("skips duplicate confirmation email on an idempotent replay", async () => {
    mockCreateDirectBooking.mockResolvedValue({
      success: true,
      alreadyBooked: true,
      booking: createdSummary,
    });

    const response = await createBooking(validPayload);
    expect(response.success).toBe(true);
    if (response.success) {
      expect(response.alreadyBooked).toBe(true);
      expect(response.emailDelivery).toEqual({
        status: "SKIPPED",
        recipient: "alice@example.com",
      });
    }
    expect(mockEmailSend).not.toHaveBeenCalled();
  });

  it("returns a generic fallback error if the booking service throws unexpectedly", async () => {
    mockCreateDirectBooking.mockRejectedValue(
      new Error("Database connection dropped"),
    );
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await createBooking(validPayload);

    expect(response.success).toBe(false);
    if (!response.success) {
      expect(response.error).toContain("unexpected error occurred");
    }
    consoleSpy.mockRestore();
  });

  it("keeps the booking successful when confirmation email delivery fails", async () => {
    mockCreateDirectBooking.mockResolvedValue({
      success: true,
      alreadyBooked: false,
      booking: createdSummary,
    });
    mockEmailSend.mockResolvedValue({
      data: null,
      error: { message: "Provider unavailable" },
    });
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await createBooking(validPayload);

    expect(response.success).toBe(true);
    if (response.success) {
      expect(response.bookingId).toBe("bk_new_789");
      expect(response.emailDelivery.status).toBe("FAILED");
    }
    consoleSpy.mockRestore();
  });
});
