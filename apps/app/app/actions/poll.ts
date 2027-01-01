// apps/app/actions/poll.ts
"use server";

import { auth } from "@/auth";
import { db } from "@repo/db";
import {
  CreatePollSchema,
  PollFormState,
  SubmitPollVotesSchema,
  type SubmitPollVotesInput,
} from "@/lib/schemas/poll";
import { redirect } from "next/navigation";
import { localizedPath } from "@/lib/navigation";
import { ensurePersonalWorkspace } from "@/lib/workspaces/ensure-personal-workspace";
import { fromZonedTime } from "date-fns-tz";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { finalizePoll } from "@/lib/polls/finalize-poll";
import { cancelPoll } from "@/lib/polls/cancel-poll";
import { updateParticipantRole } from "@/lib/polls/update-participant-role";

export async function createPoll(
  locale: string,
  prevState: PollFormState,
  formData: FormData,
): Promise<PollFormState> {
  const session = await auth();

  if (!session?.user?.id) {
    return {
      errors: {
        formError: ["Unauthorized: You must be signed in to create a poll."],
      },
    };
  }

  // Extract raw form entries
  const descriptionRaw = formData.get("description") as string | null;

  const rawData = {
    title: formData.get("title"),
    description: descriptionRaw?.trim() || undefined, // Store undefined/null when empty
    durationMinutes: formData.get("durationMinutes"),
    deadlineLocal: formData.get("deadlineLocal"),
    candidateLocalStarts: formData.getAll("candidateLocalStarts"),
  };

  // Validate using Zod
  const validatedFields = CreatePollSchema.safeParse(rawData);

  if (!validatedFields.success) {
    return {
      errors: validatedFields.error.flatten().fieldErrors,
    };
  }

  const {
    title,
    description,
    durationMinutes,
    deadlineLocal,
    candidateLocalStarts,
  } =
    validatedFields.data;

  // Generate unique URL slug
  const baseSlug = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const randomSuffix = Math.random().toString(36).substring(2, 7);
  const slug = `${baseSlug || "poll"}-${randomSuffix}`;

  let createdSlug = "";

  try {
    const [workspace, organizer] = await Promise.all([
      ensurePersonalWorkspace({
        userId: session.user.id,
        userName: session.user.name,
      }),
      db.user.findUnique({
        where: { id: session.user.id },
        select: { timeZone: true },
      }),
    ]);

    if (!organizer) {
      return {
        errors: { formError: ["The organizer account could not be found."] },
      };
    }

    try {
      new Intl.DateTimeFormat("en", {
        timeZone: organizer.timeZone,
      }).format();
    } catch {
      return {
        errors: {
          formError: ["Set a valid timezone in Availability before creating a poll."],
        },
      };
    }

    const candidateIntervals = candidateLocalStarts.map((localStart) => {
      const id = randomUUID();
      const startAt = fromZonedTime(`${localStart}:00`, organizer.timeZone);
      const endAt = new Date(startAt.getTime() + durationMinutes * 60 * 1000);

      return {
        id,
        startAt,
        endAt,
      };
    });

    if (candidateIntervals.some(({ startAt }) => startAt <= new Date())) {
      return {
        errors: {
          candidateLocalStarts: ["Candidate times must be in the future."],
        },
      };
    }

    const deadlineAt = deadlineLocal
      ? fromZonedTime(`${deadlineLocal}:00`, organizer.timeZone)
      : null;
    const earliestCandidate = candidateIntervals.reduce(
      (earliest, candidate) =>
        candidate.startAt < earliest ? candidate.startAt : earliest,
      candidateIntervals[0].startAt,
    );

    if (
      deadlineAt &&
      (deadlineAt <= new Date() || deadlineAt >= earliestCandidate)
    ) {
      return {
        errors: {
          deadlineLocal: [
            "The response deadline must be in the future and before the earliest candidate.",
          ],
        },
      };
    }

    const poll = await db.poll.create({
      data: {
        title,
        description,
        slug,
        hostId: session.user.id,
        workspaceId: workspace.id,
        durationMinutes,
        organizerTimeZone: organizer.timeZone,
        deadlineAt,
        candidates: {
          create: candidateIntervals,
        },
        slots: {
          create: candidateIntervals.map(({ id, startAt, endAt }) => ({
            id,
            startTime: startAt,
            endTime: endAt,
          })),
        },
      },
    });

    createdSlug = poll.slug;
  } catch (error) {
    console.error("Failed to create poll:", error);
    return {
      errors: {
        formError: ["Database error: Failed to create poll. Please try again."],
      },
    };
  }

  // Redirect host after successful creation
  redirect(localizedPath(locale, `/poll/${createdSlug}`));
}

export type SubmitPollVotesResult =
  | { success: true }
  | {
      success: false;
      error: "INVALID_SUBMISSION" | "POLL_NOT_OPEN" | "DATABASE_ERROR";
    };

const anonymousVoteCookieName = (pollId: string) =>
  `slotsyncro_poll_${pollId}`;

const hashEditToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export async function submitPollVotes(
  data: SubmitPollVotesInput,
): Promise<SubmitPollVotesResult> {
  const session = await auth();
  const validatedFields = SubmitPollVotesSchema.safeParse(data);

  if (!validatedFields.success) {
    return { success: false, error: "INVALID_SUBMISSION" };
  }

  const { pollId, participantName, participantEmail, votes } =
    validatedFields.data;
  const userId = session?.user?.id ?? null;
  const cookieStore = await cookies();
  const cookieName = anonymousVoteCookieName(pollId);
  const existingEditToken = userId ? undefined : cookieStore.get(cookieName)?.value;
  const newEditToken = userId ? undefined : randomBytes(32).toString("base64url");
  let shouldSetEditCookie = false;

  try {
    await db.$transaction(async (tx) => {
      const poll = await tx.poll.findUnique({
        where: { id: pollId },
        select: {
          status: true,
          deadlineAt: true,
          candidates: { select: { id: true } },
          slots: { select: { id: true } },
        },
      });

      if (!poll) {
        throw new InvalidPollSubmissionError();
      }

      if (
        poll.status !== "OPEN" ||
        (poll.deadlineAt !== null && poll.deadlineAt <= new Date())
      ) {
        throw new PollNotOpenError();
      }

      // Polls created before M2 have no normalized candidates. Keep their
      // legacy Availability write path until they are backfilled.
      if (poll.candidates.length === 0) {
        const legacySlotIds = new Set(poll.slots.map(({ id }) => id));
        const submittedSlotIds = new Set(votes.map(({ slotId }) => slotId));
        if (
          votes.length !== legacySlotIds.size ||
          submittedSlotIds.size !== legacySlotIds.size ||
          votes.some(({ slotId }) => !legacySlotIds.has(slotId))
        ) {
          throw new InvalidPollSubmissionError();
        }

        await tx.availability.deleteMany({
          where: {
            pollId,
            ...(userId
              ? { userId }
              : {
                  userId: null,
                  participantName: {
                    equals: participantName,
                    mode: "insensitive" as const,
                  },
                }),
          },
        });
        await tx.availability.createMany({
          data: votes.map((vote) => ({
            pollId,
            timeSlotId: vote.slotId,
            participantName,
            participantEmail: participantEmail?.trim() || null,
            userId,
            status: vote.status,
          })),
        });
        return;
      }

      const candidateIds = new Set(poll.candidates.map(({ id }) => id));
      const submittedCandidateIds = new Set(votes.map(({ slotId }) => slotId));
      if (
        votes.length !== candidateIds.size ||
        submittedCandidateIds.size !== candidateIds.size ||
        votes.some(({ slotId }) => !candidateIds.has(slotId))
      ) {
        throw new InvalidPollSubmissionError();
      }

      let participantId: string;

      if (userId) {
        const participant = await tx.pollParticipant.upsert({
          where: { pollId_userId: { pollId, userId } },
          update: {
            displayName: participantName,
            email: participantEmail?.trim() || null,
            responseStatus: "RESPONDED",
            respondedAt: new Date(),
          },
          create: {
            pollId,
            userId,
            displayName: participantName,
            email: participantEmail?.trim() || null,
            responseStatus: "RESPONDED",
            respondedAt: new Date(),
          },
          select: { id: true },
        });
        participantId = participant.id;
      } else {
        const existingParticipant = existingEditToken
          ? await tx.pollParticipant.findFirst({
              where: {
                pollId,
                editTokenHash: hashEditToken(existingEditToken),
              },
              select: { id: true },
            })
          : null;

        if (existingParticipant) {
          const participant = await tx.pollParticipant.update({
            where: { id: existingParticipant.id },
            data: {
              displayName: participantName,
              email: participantEmail?.trim() || null,
              responseStatus: "RESPONDED",
              respondedAt: new Date(),
            },
            select: { id: true },
          });
          participantId = participant.id;
        } else {
          const participant = await tx.pollParticipant.create({
            data: {
              pollId,
              displayName: participantName,
              email: participantEmail?.trim() || null,
              editTokenHash: hashEditToken(newEditToken!),
              responseStatus: "RESPONDED",
              respondedAt: new Date(),
            },
            select: { id: true },
          });
          participantId = participant.id;
          shouldSetEditCookie = true;
        }
      }

      await tx.pollPreference.deleteMany({ where: { participantId } });
      await tx.pollPreference.createMany({
        data: votes.map(({ slotId, status }) => ({
          pollId,
          participantId,
          candidateId: slotId,
          status,
        })),
      });
    });

    if (shouldSetEditCookie && newEditToken) {
      cookieStore.set(cookieName, newEditToken, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 60 * 60 * 24 * 90,
      });
    }

    return { success: true };
  } catch (error) {
    if (error instanceof InvalidPollSubmissionError) {
      return { success: false, error: "INVALID_SUBMISSION" };
    }
    if (error instanceof PollNotOpenError) {
      return { success: false, error: "POLL_NOT_OPEN" };
    }
    console.error("Failed to submit poll votes:", error);
    return { success: false, error: "DATABASE_ERROR" };
  }
}

class InvalidPollSubmissionError extends Error {}
class PollNotOpenError extends Error {}

const FinalizePollActionSchema = z.object({
  pollId: z.string().trim().min(1),
  pollSlug: z.string().trim().min(1).max(160),
  candidateId: z.string().trim().min(1),
  locale: z.string().trim().min(2).max(10),
});

export type FinalizePollActionResult =
  | { success: true; alreadyFinalized: boolean }
  | {
      success: false;
      error:
        | "INVALID_SUBMISSION"
        | "UNAUTHENTICATED"
        | "POLL_NOT_FOUND"
        | "FORBIDDEN"
        | "POLL_NOT_OPEN"
        | "CANDIDATE_NOT_FOUND"
        | "WORKSPACE_REQUIRED"
        | "DATABASE_ERROR";
    };

export async function finalizePollAction(input: {
  pollId: string;
  pollSlug: string;
  candidateId: string;
  locale: string;
}): Promise<FinalizePollActionResult> {
  const session = await auth();
  if (!session?.user?.id) {
    return { success: false, error: "UNAUTHENTICATED" };
  }

  const validatedInput = FinalizePollActionSchema.safeParse(input);
  if (!validatedInput.success) {
    return { success: false, error: "INVALID_SUBMISSION" };
  }

  try {
    const result = await finalizePoll({
      pollId: validatedInput.data.pollId,
      candidateId: validatedInput.data.candidateId,
      actorUserId: session.user.id,
    });

    if (!result.success) {
      return result;
    }

    revalidatePath(
      localizedPath(
        validatedInput.data.locale,
        `/poll/${validatedInput.data.pollSlug}`,
      ),
    );

    return {
      success: true,
      alreadyFinalized: result.alreadyFinalized,
    };
  } catch (error) {
    console.error("Failed to finalize poll:", error);
    return { success: false, error: "DATABASE_ERROR" };
  }
}

const CancelPollActionSchema = z.object({
  pollId: z.string().trim().min(1),
  pollSlug: z.string().trim().min(1).max(160),
  locale: z.string().trim().min(2).max(10),
});

export type CancelPollActionResult =
  | { success: true; alreadyCancelled: boolean }
  | {
      success: false;
      error:
        | "INVALID_SUBMISSION"
        | "UNAUTHENTICATED"
        | "POLL_NOT_FOUND"
        | "FORBIDDEN"
        | "POLL_NOT_OPEN"
        | "DATABASE_ERROR";
    };

export async function cancelPollAction(input: {
  pollId: string;
  pollSlug: string;
  locale: string;
}): Promise<CancelPollActionResult> {
  const session = await auth();
  if (!session?.user?.id) {
    return { success: false, error: "UNAUTHENTICATED" };
  }

  const validatedInput = CancelPollActionSchema.safeParse(input);
  if (!validatedInput.success) {
    return { success: false, error: "INVALID_SUBMISSION" };
  }

  try {
    const result = await cancelPoll({
      pollId: validatedInput.data.pollId,
      actorUserId: session.user.id,
    });

    if (!result.success) {
      return result;
    }

    revalidatePath(
      localizedPath(
        validatedInput.data.locale,
        `/poll/${validatedInput.data.pollSlug}`,
      ),
    );

    return result;
  } catch (error) {
    console.error("Failed to cancel poll:", error);
    return { success: false, error: "DATABASE_ERROR" };
  }
}

const UpdateParticipantRoleActionSchema = z.object({
  pollId: z.string().trim().min(1),
  pollSlug: z.string().trim().min(1).max(160),
  participantId: z.string().trim().min(1),
  role: z.enum(["REQUIRED", "OPTIONAL"]),
  locale: z.string().trim().min(2).max(10),
});

export type UpdateParticipantRoleActionResult =
  | { success: true }
  | {
      success: false;
      error:
        | "INVALID_SUBMISSION"
        | "UNAUTHENTICATED"
        | "POLL_NOT_FOUND"
        | "PARTICIPANT_NOT_FOUND"
        | "FORBIDDEN"
        | "POLL_NOT_OPEN"
        | "DATABASE_ERROR";
    };

export async function updateParticipantRoleAction(input: {
  pollId: string;
  pollSlug: string;
  participantId: string;
  role: "REQUIRED" | "OPTIONAL";
  locale: string;
}): Promise<UpdateParticipantRoleActionResult> {
  const session = await auth();
  if (!session?.user?.id) {
    return { success: false, error: "UNAUTHENTICATED" };
  }

  const validatedInput = UpdateParticipantRoleActionSchema.safeParse(input);
  if (!validatedInput.success) {
    return { success: false, error: "INVALID_SUBMISSION" };
  }

  try {
    const result = await updateParticipantRole({
      pollId: validatedInput.data.pollId,
      participantId: validatedInput.data.participantId,
      role: validatedInput.data.role,
      actorUserId: session.user.id,
    });

    if (!result.success) {
      return result;
    }

    revalidatePath(
      localizedPath(
        validatedInput.data.locale,
        `/poll/${validatedInput.data.pollSlug}`,
      ),
    );

    return { success: true };
  } catch (error) {
    console.error("Failed to update poll participant role:", error);
    return { success: false, error: "DATABASE_ERROR" };
  }
}
