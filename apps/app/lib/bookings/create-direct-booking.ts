import "server-only";

import { db } from "@repo/db";
import { ensurePersonalWorkspace } from "@/lib/workspaces/ensure-personal-workspace";

// Keep transaction acquisition/duration bounded; never run email or other
// external network work inside the host lock transaction.
export const bookingTransactionOptions = { maxWait: 10_000, timeout: 20_000 };

export type CreateDirectBookingInput = {
  eventTypeId: string;
  hostId: string;
  guestName: string;
  guestEmail: string;
  guestNotes?: string | null;
  guestTimeZone: string;
  startTime: Date;
  idempotencyKey?: string;
  now?: Date;
};

export type DirectBookingSummary = {
  bookingId: string;
  meetingId: string | null;
  icsUid: string;
  startAt: Date;
  endAt: Date;
  eventTitle: string;
  hostName: string;
  hostEmail: string | null;
};

export type CreateDirectBookingResult =
  | {
      success: true;
      booking: DirectBookingSummary;
      alreadyBooked: boolean;
    }
  | {
      success: false;
      error: "INVALID_TIMEZONE" | "PAST_SLOT" | "EVENT_UNAVAILABLE" | "SLOT_CONFLICT";
    };

export function isValidIanaTimeZone(timeZone: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone });
    return true;
  } catch {
    return false;
  }
}

function isUniqueIdempotencyError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const code = "code" in error ? error.code : undefined;
  return code === "P2002";
}

export async function createDirectBooking({
  eventTypeId,
  hostId,
  guestName,
  guestEmail,
  guestNotes,
  guestTimeZone,
  startTime,
  idempotencyKey,
  now = new Date(),
}: CreateDirectBookingInput): Promise<CreateDirectBookingResult> {
  if (!isValidIanaTimeZone(guestTimeZone)) {
    return { success: false, error: "INVALID_TIMEZONE" };
  }

  if (Number.isNaN(startTime.getTime()) || startTime.getTime() <= now.getTime()) {
    return { success: false, error: "PAST_SLOT" };
  }

  const normalizedIdempotencyKey = idempotencyKey?.trim() || undefined;

  // Fast idempotency check before touching workspace or acquiring the host lock.
  if (normalizedIdempotencyKey) {
    const existing = await db.booking.findUnique({
      where: { idempotencyKey: normalizedIdempotencyKey },
      select: {
        id: true,
        meetingId: true,
        icsUid: true,
        startTime: true,
        endTime: true,
        eventType: { select: { title: true } },
        host: { select: { name: true, username: true, email: true } },
      },
    });

    if (existing) {
      return {
        success: true,
        alreadyBooked: true,
        booking: {
          bookingId: existing.id,
          meetingId: existing.meetingId,
          icsUid: existing.icsUid ?? `${existing.id}@slotsyncro.com`,
          startAt: existing.startTime,
          endAt: existing.endTime,
          eventTitle: existing.eventType.title,
          hostName: existing.host.name || existing.host.username || "Host",
          hostEmail: existing.host.email,
        },
      };
    }
  }

  const hostLookup = await db.user.findUnique({
    where: { id: hostId },
    select: { name: true, username: true, email: true, timeZone: true },
  });

  if (!hostLookup) {
    return { success: false, error: "EVENT_UNAVAILABLE" };
  }

  const workspace = await ensurePersonalWorkspace({
    userId: hostId,
    userName: hostLookup.name || hostLookup.username,
  });

  try {
    return await db.$transaction(async (tx) => {
      // Serialize concurrent direct-booking attempts for the same host.
      // Different hosts never block each other.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${hostId}, 0))`;

      if (normalizedIdempotencyKey) {
        const existingInTx = await tx.booking.findUnique({
          where: { idempotencyKey: normalizedIdempotencyKey },
          select: {
            id: true,
            meetingId: true,
            icsUid: true,
            startTime: true,
            endTime: true,
            eventType: { select: { title: true } },
            host: { select: { name: true, username: true, email: true } },
          },
        });

        if (existingInTx) {
          return {
            success: true,
            alreadyBooked: true,
            booking: {
              bookingId: existingInTx.id,
              meetingId: existingInTx.meetingId,
              icsUid: existingInTx.icsUid ?? `${existingInTx.id}@slotsyncro.com`,
              startAt: existingInTx.startTime,
              endAt: existingInTx.endTime,
              eventTitle: existingInTx.eventType.title,
              hostName:
                existingInTx.host.name || existingInTx.host.username || "Host",
              hostEmail: existingInTx.host.email,
            },
          };
        }
      }

      const eventType = await tx.eventType.findUnique({
        where: { id: eventTypeId },
        select: {
          duration: true,
          bufferBefore: true,
          bufferAfter: true,
          userId: true,
          isArchived: true,
          title: true,
        },
      });

      if (!eventType || eventType.isArchived || eventType.userId !== hostId) {
        return { success: false, error: "EVENT_UNAVAILABLE" };
      }

      const endTime = new Date(
        startTime.getTime() + eventType.duration * 60 * 1000,
      );
      const bufferedStart = new Date(
        startTime.getTime() - eventType.bufferBefore * 60 * 1000,
      );
      const bufferedEnd = new Date(
        endTime.getTime() + eventType.bufferAfter * 60 * 1000,
      );

      const conflictingBooking = await tx.booking.findFirst({
        where: {
          hostId,
          status: { in: ["PENDING", "ACCEPTED"] },
          AND: [
            { startTime: { lt: bufferedEnd } },
            { endTime: { gt: bufferedStart } },
          ],
        },
        select: { id: true },
      });

      if (conflictingBooking) {
        return { success: false, error: "SLOT_CONFLICT" };
      }

      const hostDisplayName = hostLookup.name || hostLookup.username || "Host";
      const normalizedNotes = guestNotes?.trim() || null;
      const icsUid = `${crypto.randomUUID()}@slotsyncro.com`;

      const meeting = await tx.meeting.create({
        data: {
          workspaceId: workspace.id,
          origin: "DIRECT_BOOKING",
          status: "CONFIRMED",
          titleSnapshot: `${eventType.title} with ${hostDisplayName}`,
          descriptionSnapshot: normalizedNotes,
          startAt: startTime,
          endAt: endTime,
          displayTimeZone: hostLookup.timeZone || "UTC",
        },
        select: { id: true },
      });

      await tx.meetingParticipant.createMany({
        data: [
          {
            meetingId: meeting.id,
            userId: hostId,
            role: "HOST",
            displayNameSnapshot: hostDisplayName,
            emailSnapshot: hostLookup.email,
          },
          {
            meetingId: meeting.id,
            role: "REQUIRED",
            displayNameSnapshot: guestName,
            emailSnapshot: guestEmail,
          },
        ],
      });

      await tx.meetingEvent.create({
        data: {
          meetingId: meeting.id,
          type: "SCHEDULED",
          metadata: {
            origin: "DIRECT_BOOKING",
            eventTypeId,
            guestTimeZone,
          },
        },
      });

      const newBooking = await tx.booking.create({
        data: {
          eventTypeId,
          hostId,
          guestName,
          guestEmail,
          guestNotes: normalizedNotes,
          guestTimeZone,
          startTime,
          endTime,
          status: "ACCEPTED",
          icsUid,
          idempotencyKey: normalizedIdempotencyKey ?? null,
          meetingId: meeting.id,
        },
        select: { id: true },
      });

      return {
        success: true,
        alreadyBooked: false,
        booking: {
          bookingId: newBooking.id,
          meetingId: meeting.id,
          icsUid,
          startAt: startTime,
          endAt: endTime,
          eventTitle: eventType.title,
          hostName: hostDisplayName,
          hostEmail: hostLookup.email,
        },
      };
    }, bookingTransactionOptions);
  } catch (error) {
    if (normalizedIdempotencyKey && isUniqueIdempotencyError(error)) {
      const existing = await db.booking.findUnique({
        where: { idempotencyKey: normalizedIdempotencyKey },
        select: {
          id: true,
          meetingId: true,
          icsUid: true,
          startTime: true,
          endTime: true,
          eventType: { select: { title: true } },
          host: { select: { name: true, username: true, email: true } },
        },
      });

      if (existing) {
        return {
          success: true,
          alreadyBooked: true,
          booking: {
            bookingId: existing.id,
            meetingId: existing.meetingId,
            icsUid: existing.icsUid ?? `${existing.id}@slotsyncro.com`,
            startAt: existing.startTime,
            endAt: existing.endTime,
            eventTitle: existing.eventType.title,
            hostName: existing.host.name || existing.host.username || "Host",
            hostEmail: existing.host.email,
          },
        };
      }
    }

    throw error;
  }
}
