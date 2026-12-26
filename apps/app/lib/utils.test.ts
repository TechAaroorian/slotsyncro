// apps/app/lib/__tests__/utils.test.ts
import { describe, it, expect } from "vitest";
import { cn } from "./utils";
import { CreatePollSchema } from "./schemas/poll";

describe("lib/utils.ts - cn()", () => {
  it("should merge tailwind classes properly", () => {
    const result = cn("px-2 py-1", "bg-blue-500", { "text-white": true });
    expect(result).toContain("px-2");
    expect(result).toContain("bg-blue-500");
    expect(result).toContain("text-white");
  });
});

describe("lib/schemas/poll.ts", () => {
  it("should transform empty or whitespace description to undefined (Branch: val === '')", () => {
    const dataWithEmptyDesc = {
      title: "Team Retrospective",
      description: "   ", // Trims to "" -> transforms to undefined
      durationMinutes: 60,
      candidateLocalStarts: ["2027-08-10T09:00", "2027-08-11T10:00"],
    };

    const parsed = CreatePollSchema.safeParse(dataWithEmptyDesc);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.description).toBeUndefined();
    }
  });

  it("should retain non-empty description (Branch: val !== '')", () => {
    const dataWithValidDesc = {
      title: "Team Retrospective",
      description: "Sprint 42 recap and backlog grooming", // Non-empty -> returns val
      durationMinutes: 60,
      candidateLocalStarts: ["2027-08-10T09:00", "2027-08-11T10:00"],
    };

    const parsed = CreatePollSchema.safeParse(dataWithValidDesc);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.description).toBe(
        "Sprint 42 recap and backlog grooming",
      );
    }
  });

  it("should fail validation if candidateLocalStarts is empty", () => {
    const invalidData = {
      title: "Team Retrospective",
      durationMinutes: 60,
      candidateLocalStarts: [],
    };

    const parsed = CreatePollSchema.safeParse(invalidData);
    expect(parsed.success).toBe(false);
  });

  it("deduplicates candidates and validates meeting duration", () => {
    const parsed = CreatePollSchema.safeParse({
      title: "Team Retrospective",
      durationMinutes: "45",
      candidateLocalStarts: [
        "2027-08-11T10:00",
        "2027-08-10T09:00",
        "2027-08-10T09:00",
      ],
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.durationMinutes).toBe(45);
      expect(parsed.data.candidateLocalStarts).toEqual([
        "2027-08-10T09:00",
        "2027-08-11T10:00",
      ]);
    }
  });

  it("accepts an optional local response deadline and rejects malformed values", () => {
    const valid = CreatePollSchema.safeParse({
      title: "Team Retrospective",
      durationMinutes: 60,
      deadlineLocal: "2027-08-09T18:00",
      candidateLocalStarts: ["2027-08-10T09:00"],
    });
    const invalid = CreatePollSchema.safeParse({
      title: "Team Retrospective",
      durationMinutes: 60,
      deadlineLocal: "tomorrow evening",
      candidateLocalStarts: ["2027-08-10T09:00"],
    });

    expect(valid.success).toBe(true);
    expect(invalid.success).toBe(false);
  });
});
