"use client";

import { useState, useTransition } from "react";
import { LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { updateParticipantRoleAction } from "@/app/actions/poll";

type ParticipantRole = "REQUIRED" | "OPTIONAL";
type PreferenceStatus = "YES" | "IF_NEEDED" | "NO";

interface ParticipantResponse {
  id: string;
  displayName: string;
  email: string | null;
  role: ParticipantRole;
  preferences: Array<{
    candidateId: string;
    formattedTime: string;
    status: PreferenceStatus;
  }>;
}

interface PollParticipantManagerProps {
  pollId: string;
  pollSlug: string;
  locale: string;
  participants: ParticipantResponse[];
  editable: boolean;
}

export function PollParticipantManager({
  pollId,
  pollSlug,
  locale,
  participants,
  editable,
}: PollParticipantManagerProps) {
  const t = useTranslations("PollParticipants");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [pendingParticipantId, setPendingParticipantId] = useState<string | null>(
    null,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleRoleChange = (
    participantId: string,
    role: ParticipantRole,
  ) => {
    setErrorMessage(null);
    setPendingParticipantId(participantId);

    startTransition(async () => {
      const result = await updateParticipantRoleAction({
        pollId,
        pollSlug,
        participantId,
        role,
        locale,
      });

      if (!result.success) {
        setPendingParticipantId(null);
        setErrorMessage(
          result.error === "FORBIDDEN"
            ? t("forbiddenError")
            : result.error === "POLL_NOT_OPEN"
              ? t("closedError")
              : t("genericError"),
        );
        return;
      }

      setPendingParticipantId(null);
      router.refresh();
    });
  };

  return (
    <section className="space-y-4 rounded-2xl border bg-card p-6">
      <div>
        <h2 className="text-xl font-semibold">{t("title")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(editable ? "description" : "closedDescription")}
        </p>
      </div>

      {participants.length === 0 ? (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <ul className="space-y-3">
          {participants.map((participant) => (
            <li key={participant.id} className="rounded-xl border p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className="font-semibold">{participant.displayName}</p>
                  {participant.email && (
                    <p className="text-sm text-muted-foreground">
                      {participant.email}
                    </p>
                  )}
                </div>

                {editable ? (
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <span>{t("roleLabel")}</span>
                    {pendingParticipantId === participant.id && (
                      <LoaderCircle
                        aria-hidden="true"
                        className="h-4 w-4 animate-spin"
                      />
                    )}
                    <select
                      value={participant.role}
                      onChange={(event) =>
                        handleRoleChange(
                          participant.id,
                          event.target.value as ParticipantRole,
                        )
                      }
                      disabled={isPending}
                      aria-label={t("roleFor", { name: participant.displayName })}
                      className="rounded-md border bg-background px-3 py-2"
                    >
                      <option value="REQUIRED">{t("required")}</option>
                      <option value="OPTIONAL">{t("optional")}</option>
                    </select>
                  </label>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {t("roleLabel")}: {t(participant.role === "REQUIRED" ? "required" : "optional")}
                  </p>
                )}
              </div>

              <dl className="mt-4 grid gap-2 sm:grid-cols-2">
                {participant.preferences.map((preference) => (
                  <div
                    key={preference.candidateId}
                    className="flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2 text-sm"
                  >
                    <dt>{preference.formattedTime}</dt>
                    <dd className="font-semibold">
                      {t(`status.${preference.status}`)}
                    </dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}

      {errorMessage && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage}
        </p>
      )}
    </section>
  );
}
