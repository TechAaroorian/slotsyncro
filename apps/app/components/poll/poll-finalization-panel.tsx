"use client";

import { useState, useTransition } from "react";
import { LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { cancelPollAction, finalizePollAction } from "@/app/actions/poll";

interface CandidateOption {
  id: string;
  formattedTime: string;
}

interface PollFinalizationPanelProps {
  pollId: string;
  pollSlug: string;
  locale: string;
  candidates: CandidateOption[];
}

export function PollFinalizationPanel({
  pollId,
  pollSlug,
  locale,
  candidates,
}: PollFinalizationPanelProps) {
  const t = useTranslations("PollFinalization");
  const router = useRouter();
  const [candidateId, setCandidateId] = useState(candidates[0]?.id ?? "");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [pendingAction, setPendingAction] = useState<"finalize" | "cancel" | null>(null);

  const handleFinalize = () => {
    setErrorMessage(null);
    setPendingAction("finalize");
    startTransition(async () => {
      const result = await finalizePollAction({
        pollId,
        pollSlug,
        candidateId,
        locale,
      });

      if (!result.success) {
        setPendingAction(null);
        setErrorMessage(
          result.error === "FORBIDDEN"
            ? t("forbiddenError")
            : result.error === "CANDIDATE_NOT_FOUND"
              ? t("candidateError")
              : result.error === "POLL_NOT_OPEN"
                ? t("closedError")
                : t("genericError"),
        );
        return;
      }

      router.refresh();
    });
  };

  const handleCancel = () => {
    if (!window.confirm(t("cancelConfirmation"))) return;

    setErrorMessage(null);
    setPendingAction("cancel");
    startTransition(async () => {
      const result = await cancelPollAction({ pollId, pollSlug, locale });

      if (!result.success) {
        setPendingAction(null);
        setErrorMessage(
          result.error === "FORBIDDEN"
            ? t("forbiddenError")
            : result.error === "POLL_NOT_OPEN"
              ? t("closedError")
              : t("cancelError"),
        );
        return;
      }

      router.refresh();
    });
  };

  return (
    <section className="space-y-4 rounded-2xl border border-primary/30 bg-primary/5 p-6">
      <div>
        <h2 className="text-xl font-semibold">{t("title")}</h2>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>

      <fieldset className="space-y-2">
        <legend className="sr-only">{t("candidateLegend")}</legend>
        {candidates.map((candidate) => (
          <label
            key={candidate.id}
            className="flex cursor-pointer items-center gap-3 rounded-xl border bg-background p-3 has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary"
          >
            <input
              type="radio"
              name="finalCandidate"
              value={candidate.id}
              checked={candidateId === candidate.id}
              onChange={() => setCandidateId(candidate.id)}
              disabled={isPending}
            />
            <span className="font-medium">{candidate.formattedTime}</span>
          </label>
        ))}
      </fieldset>

      {errorMessage && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage}
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          onClick={handleFinalize}
          disabled={isPending || !candidateId}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-5 py-2.5 font-semibold text-primary-foreground disabled:cursor-wait disabled:opacity-70 sm:w-auto"
        >
          {pendingAction === "finalize" && (
            <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
          )}
          {pendingAction === "finalize" ? t("finalizing") : t("finalize")}
        </button>
        <button
          type="button"
          onClick={handleCancel}
          disabled={isPending}
          className="rounded-lg border border-destructive/40 px-5 py-2.5 font-semibold text-destructive hover:bg-destructive/10 disabled:cursor-wait disabled:opacity-70"
        >
          {pendingAction === "cancel" ? t("cancelling") : t("cancel")}
        </button>
      </div>
    </section>
  );
}
