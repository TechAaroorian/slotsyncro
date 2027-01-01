"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { createPoll } from "@/app/actions/poll";
import { PollFormState } from "@/lib/schemas/poll";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";

const initialState: PollFormState = {};
const quickTimes = ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00"];

function localDateValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function CreatePollForm({
  locale,
  organizerTimeZone,
}: {
  locale: string;
  organizerTimeZone: string;
}) {
  const t = useTranslations("CreatePoll");
  const createLocalizedPoll = createPoll.bind(null, locale);
  const [state, formAction, isPending] = useActionState(
    createLocalizedPoll,
    initialState,
  );
  const [candidateDate, setCandidateDate] = useState(() => localDateValue(new Date()));
  const [selectedCandidates, setSelectedCandidates] = useState<string[]>([]);
  const [customTime, setCustomTime] = useState("");

  function toggleTime(time: string) {
    const candidate = `${candidateDate}T${time}`;
    setSelectedCandidates((current) =>
      current.includes(candidate)
        ? current.filter((value) => value !== candidate)
        : [...current, candidate].sort(),
    );
  }

  function addCustomTime() {
    if (!customTime) return;
    const candidate = `${candidateDate}T${customTime}`;
    setSelectedCandidates((current) =>
      current.includes(candidate)
        ? current
        : [...current, candidate].sort(),
    );
    setCustomTime("");
  }

  return (
    <Card className="w-full shadow-sm">
      <CardContent className="pt-6">
        <form action={formAction} className="space-y-5">
          {/* General Form Error */}
          {state.errors?.formError && (
            <div className="p-3 bg-destructive/10 border border-destructive/20 rounded-lg text-xs text-destructive font-medium">
              {state.errors.formError[0]}
            </div>
          )}

          {/* Poll Title */}
          <div className="space-y-2">
            <Label htmlFor="title">{t("titleLabel")}</Label>
            <Input
              id="title"
              name="title"
              placeholder={t("titlePlaceholder")}
            />
            {state.errors?.title && (
              <p className="text-xs text-destructive font-medium">
                {state.errors.title[0]}
              </p>
            )}
          </div>

          {/* Description */}
          <div className="space-y-2">
            <Label htmlFor="description">{t("descLabel")}</Label>
            <Input
              id="description"
              name="description"
              placeholder={t("descPlaceholder")}
            />
            {state.errors?.description && (
              <p className="text-xs text-destructive font-medium">
                {state.errors.description[0]}
              </p>
            )}
          </div>

          {/* Candidate builder */}
          <div className="space-y-2">
            <Label htmlFor="candidateDate">{t("dateLabel")}</Label>
            <Input
              id="candidateDate"
              type="date"
              value={candidateDate}
              min={localDateValue(new Date())}
              onChange={(event) => setCandidateDate(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {t("timeZoneHint", { timeZone: organizerTimeZone })}
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="durationMinutes">{t("durationLabel")}</Label>
            <Input
              id="durationMinutes"
              name="durationMinutes"
              type="number"
              min={15}
              max={480}
              step={15}
              defaultValue={60}
            />
            {state.errors?.durationMinutes && (
              <p className="text-xs text-destructive font-medium">
                {state.errors.durationMinutes[0]}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="deadlineLocal">{t("deadlineLabel")}</Label>
            <Input
              id="deadlineLocal"
              name="deadlineLocal"
              type="datetime-local"
            />
            <p className="text-xs text-muted-foreground">
              {t("deadlineHint", { timeZone: organizerTimeZone })}
            </p>
            {state.errors?.deadlineLocal && (
              <p className="text-xs font-medium text-destructive">
                {state.errors.deadlineLocal[0]}
              </p>
            )}
          </div>

          {/* Time Slots Selection */}
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">{t("slotsLabel")}</legend>
            <p className="text-xs text-muted-foreground">{t("slotsHint")}</p>
            <div className="grid grid-cols-3 gap-2">
              {quickTimes.map((time) => (
                <button
                  type="button"
                  aria-pressed={selectedCandidates.includes(`${candidateDate}T${time}`)}
                  onClick={() => toggleTime(time)}
                  key={time}
                  className="rounded-lg border border-border p-2.5 text-xs font-medium transition-colors hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                >
                  {time}
                </button>
              ))}
            </div>
            <div className="flex items-end gap-2">
              <div className="flex-1 space-y-2">
                <Label htmlFor="customTime">{t("customTimeLabel")}</Label>
                <Input id="customTime" type="time" value={customTime} onChange={(event) => setCustomTime(event.target.value)} />
              </div>
              <Button type="button" variant="outline" onClick={addCustomTime} disabled={!customTime}>
                {t("addTime")}
              </Button>
            </div>
            {selectedCandidates.length > 0 && (
              <div className="flex flex-wrap gap-2" aria-label={t("selectedTimesLabel")}>
                {selectedCandidates.map((candidate) => (
                  <span key={candidate} className="inline-flex items-center gap-2 rounded-full bg-muted px-3 py-1 text-sm">
                    {candidate.replace("T", " · ")}
                    <button type="button" onClick={() => setSelectedCandidates((current) => current.filter((value) => value !== candidate))} aria-label={t("removeTime", { time: candidate.replace("T", " ") })} className="font-bold text-muted-foreground hover:text-foreground">×</button>
                    <input type="hidden" name="candidateLocalStarts" value={candidate} />
                  </span>
                ))}
              </div>
            )}
            {state.errors?.candidateLocalStarts && (
              <p className="text-xs text-destructive font-medium">
                {state.errors.candidateLocalStarts[0]}
              </p>
            )}
          </fieldset>

          {/* Submit Button */}
          <Button
            type="submit"
            disabled={isPending}
            className="w-full font-bold"
          >
            {isPending ? t("submitting") : t("submitBtn")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
