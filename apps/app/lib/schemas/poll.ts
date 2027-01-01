// apps/app/lib/schemas/poll.ts
import { z } from "zod";

export const CreatePollSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, { message: "Poll title must be at least 3 characters long." })
    .max(100, { message: "Poll title cannot exceed 100 characters." }),
  description: z
    .string()
    .trim()
    .max(300, { message: "Description cannot exceed 300 characters." })
    .optional()
    .transform((val) => (val === "" ? undefined : val)), // Converts empty string "" to undefined
  durationMinutes: z.coerce
    .number()
    .int()
    .min(15, { message: "Meeting duration must be at least 15 minutes." })
    .max(480, { message: "Meeting duration cannot exceed 8 hours." }),
  deadlineLocal: z.preprocess(
    (value) =>
      value == null || (typeof value === "string" && value.trim() === "")
        ? undefined
        : value,
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/, {
        message: "The response deadline must contain a valid date and time.",
      })
      .optional(),
  ),
  candidateLocalStarts: z
    .array(
      z.string().regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/, {
        message: "Each candidate must contain a valid local date and time.",
      }),
    )
    .min(1, { message: "Please select at least one candidate time." })
    .max(48, { message: "A poll can contain at most 48 candidate times." })
    .transform((candidates) => [...new Set(candidates)].sort()),
});

// TypeScript type inferred directly from the Zod Schema
export type CreatePollInput = z.infer<typeof CreatePollSchema>;

export const SubmitPollVotesSchema = z.object({
  pollId: z.string().trim().min(1),
  participantName: z.string().trim().min(1).max(100),
  participantEmail: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().email().optional(),
  ),
  votes: z
    .array(
      z.object({
        slotId: z.string().trim().min(1),
        status: z.enum(["YES", "IF_NEEDED", "NO"]),
      }),
    )
    .min(1),
});

export type SubmitPollVotesInput = z.infer<typeof SubmitPollVotesSchema>;

export type PollFormState = {
  errors?: {
    title?: string[];
    description?: string[];
    durationMinutes?: string[];
    deadlineLocal?: string[];
    candidateLocalStarts?: string[];
    formError?: string[];
  };
};
