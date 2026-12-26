import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CreatePollForm } from "@/components/create-poll-form";
import axe from "axe-core";

vi.mock("@/app/actions/poll", () => ({
  createPoll: vi.fn(),
}));

function selectedTimes() {
  const form = screen.getByRole("button", { name: "submitBtn" }).closest("form");
  expect(form).not.toBeNull();
  return new FormData(form!).getAll("candidateLocalStarts");
}

describe("CreatePollForm", () => {
  it("has no detectable component-level accessibility violations", async () => {
    const { container } = render(<CreatePollForm locale="en" organizerTimeZone="Asia/Kolkata" />);
    const results = await axe.run(container, {
      rules: {
        "color-contrast": { enabled: false },
        region: { enabled: false },
      },
    });

    expect(results.violations).toEqual([]);
  });

  it("toggles quick times into the submitted values", () => {
    render(<CreatePollForm locale="en" organizerTimeZone="Asia/Kolkata" />);

    const quickTime = screen.getByRole("button", { name: "09:00" });
    fireEvent.click(quickTime);

    expect(quickTime).toHaveAttribute("aria-pressed", "true");
    expect(selectedTimes()).toEqual([
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T09:00$/),
    ]);

    fireEvent.click(quickTime);
    expect(selectedTimes()).toEqual([]);
  });

  it("adds a custom time once and keeps submitted times sorted", () => {
    render(<CreatePollForm locale="en" organizerTimeZone="Asia/Kolkata" />);

    const customTime = screen.getByLabelText("customTimeLabel");
    fireEvent.change(customTime, { target: { value: "08:30" } });
    fireEvent.click(screen.getByRole("button", { name: "addTime" }));
    fireEvent.click(screen.getByRole("button", { name: "09:00" }));

    fireEvent.change(customTime, { target: { value: "08:30" } });
    fireEvent.click(screen.getByRole("button", { name: "addTime" }));

    expect(selectedTimes()).toEqual([
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T08:30$/),
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T09:00$/),
    ]);
  });

  it("keeps candidates selected across multiple dates", () => {
    render(<CreatePollForm locale="en" organizerTimeZone="Asia/Kolkata" />);

    const dateInput = screen.getByLabelText("dateLabel");
    fireEvent.change(dateInput, { target: { value: "2027-08-10" } });
    fireEvent.click(screen.getByRole("button", { name: "09:00" }));
    fireEvent.change(dateInput, { target: { value: "2027-08-11" } });
    fireEvent.click(screen.getByRole("button", { name: "14:00" }));

    expect(selectedTimes()).toEqual([
      "2027-08-10T09:00",
      "2027-08-11T14:00",
    ]);
  });
});
