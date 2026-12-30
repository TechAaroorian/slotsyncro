"use server";

import { createBookingSchema, type CreateBookingInput } from "@/lib/schemas";
import { createDirectBooking } from "@/lib/bookings/create-direct-booking";
import { revalidatePath } from "next/cache";
import { Resend } from "resend";
import { createEvent, type EventAttributes } from "ics";
import { BookingConfirmationEmail } from "@/components/emails/booking-confirmation";
import { render } from "@react-email/components";
import { formatInTimeZone } from "date-fns-tz";

export type EmailDeliveryResult = {
  status: "SENT" | "FAILED" | "SKIPPED";
  recipient: string;
};

export type CreateBookingSuccess = {
  success: true;
  bookingId: string;
  meetingId: string | null;
  alreadyBooked?: boolean;
  emailDelivery: EmailDeliveryResult;
};

export type CreateBookingResult =
  | CreateBookingSuccess
  | { success: false; error: string; fieldErrors?: Record<string, string[]> };

const BOOKING_ERROR_MESSAGES = {
  INVALID_TIMEZONE: "Please select a valid timezone.",
  PAST_SLOT: "Please select a future time slot.",
  EVENT_UNAVAILABLE:
    "This event type or host is no longer active or available.",
  SLOT_CONFLICT:
    "This time slot was just booked by someone else. Please select another slot.",
} as const;

export async function createBooking(
  rawInput: CreateBookingInput,
): Promise<CreateBookingResult> {
  const result = createBookingSchema.safeParse(rawInput);

  if (!result.success) {
    return {
      success: false,
      error: "Validation failed. Please review your details.",
      fieldErrors: result.error.flatten().fieldErrors,
    };
  }

  const {
    eventTypeId,
    hostId,
    guestName,
    guestEmail,
    guestNotes,
    guestTimeZone,
    startTime,
    idempotencyKey,
  } = result.data;

  try {
    const bookingResult = await createDirectBooking({
      eventTypeId,
      hostId,
      guestName,
      guestEmail,
      guestNotes,
      guestTimeZone,
      startTime: new Date(startTime),
      idempotencyKey,
    });

    if (!bookingResult.success) {
      return {
        success: false,
        error: BOOKING_ERROR_MESSAGES[bookingResult.error],
      };
    }

    const { booking, alreadyBooked } = bookingResult;

    // Retried idempotent submissions must not send duplicate confirmation emails.
    if (alreadyBooked) {
      return {
        success: true,
        bookingId: booking.bookingId,
        meetingId: booking.meetingId,
        alreadyBooked: true,
        emailDelivery: { status: "SKIPPED", recipient: guestEmail },
      };
    }

    // Generate the .ics Calendar File
    const icsEvent: EventAttributes = {
      start: [
        booking.startAt.getUTCFullYear(),
        booking.startAt.getUTCMonth() + 1, // ics months are 1-indexed
        booking.startAt.getUTCDate(),
        booking.startAt.getUTCHours(),
        booking.startAt.getUTCMinutes(),
      ],
      end: [
        booking.endAt.getUTCFullYear(),
        booking.endAt.getUTCMonth() + 1,
        booking.endAt.getUTCDate(),
        booking.endAt.getUTCHours(),
        booking.endAt.getUTCMinutes(),
      ],
      startInputType: "utc",
      startOutputType: "utc",
      title: `${booking.eventTitle} with ${booking.hostName}`,
      description: guestNotes || "Scheduled via SlotSyncro",
      attendees: [{ name: guestName, email: guestEmail }],
      uid: booking.icsUid,
      ...(booking.hostEmail
        ? {
            organizer: {
              name: booking.hostName,
              email: booking.hostEmail,
            },
          }
        : {}),
    };

    const { value: icsContent, error: icsError } = createEvent(icsEvent);
    if (icsError) console.error("ICS Generation Error:", icsError);

    // Email delivery is a secondary side effect. Once the booking exists, an
    // email provider failure must not make the client retry the booking itself.
    let emailDelivery: EmailDeliveryResult = {
      status: "FAILED",
      recipient: guestEmail,
    };

    if (icsContent) {
      try {
        const apiKey = process.env.RESEND_API_KEY;
        if (!apiKey) {
          throw new Error("RESEND_API_KEY is not configured");
        }

        const emailHtml = await render(
          BookingConfirmationEmail({
            guestName,
            hostName: booking.hostName,
            eventTitle: booking.eventTitle,
            date: formatInTimeZone(
              booking.startAt,
              guestTimeZone,
              "EEEE, MMMM d, yyyy",
            ),
            time: formatInTimeZone(
              booking.startAt,
              guestTimeZone,
              "h:mm a zzz",
            ),
          }),
        );

        const resend = new Resend(apiKey);
        const { error: resendError } = await resend.emails.send({
          from: "SlotSyncro <onboarding@resend.dev>", // Testing domain
          to: guestEmail,
          subject: `Confirmed: ${booking.eventTitle} with ${booking.hostName}`,
          html: emailHtml,
          attachments: [
            {
              filename: "invite.ics",
              content: Buffer.from(icsContent).toString("base64"),
            },
          ],
        });

        if (resendError) {
          throw new Error(resendError.message);
        }

        emailDelivery = { status: "SENT", recipient: guestEmail };
      } catch (emailError) {
        console.error(
          `Booking ${booking.bookingId} was created, but confirmation email delivery failed:`,
          emailError,
        );
      }
    }

    revalidatePath("/[locale]/[username]/[slug]", "page");
    revalidatePath("/[locale]/bookings", "page");

    return {
      success: true,
      bookingId: booking.bookingId,
      meetingId: booking.meetingId,
      alreadyBooked: false,
      emailDelivery,
    };
  } catch (error) {
    console.error("Failed to create booking:", error);
    return {
      success: false,
      error:
        "An unexpected error occurred while scheduling your meeting. Please try again.",
    };
  }
}
