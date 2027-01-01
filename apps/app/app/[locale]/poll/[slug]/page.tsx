// apps/app/app/[locale]/poll/[slug]/page.tsx
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { db } from "@repo/db";
import { HeatmapGrid } from "@/components/poll/heatmap-grid";
import { PollVotingForm } from "@/components/poll/poll-voting-form";
import { PollFinalizationPanel } from "@/components/poll/poll-finalization-panel";
import { auth } from "@/auth";
import { PollParticipantManager } from "@/components/poll/poll-participant-manager";

interface PollPageProps {
  params: Promise<{
    locale: string;
    slug: string;
  }>;
}

export default async function PollPage({ params }: PollPageProps) {
  const { locale, slug } = await params;
  const tHeatmap = await getTranslations({ locale, namespace: "PollHeatmap" });
  const tVoting = await getTranslations({ locale, namespace: "PollVoting" });

  // Fetch the public poll and optional viewer identity concurrently.
  const [poll, session] = await Promise.all([
    db.poll.findUnique({
      where: { slug },
      include: {
        host: {
          select: {
            name: true,
            image: true,
            username: true,
          },
        },
        slots: {
          orderBy: {
            startTime: "asc",
          },
          include: {
            availability: true,
          },
        },
        responses: true,
        candidates: {
          orderBy: { startAt: "asc" },
          include: {
            preferences: {
              include: {
                participant: { select: { displayName: true } },
              },
            },
          },
        },
        participants: {
          where: { responseStatus: "RESPONDED" },
          select: { id: true },
        },
        finalization: {
          select: {
            finalizedAt: true,
            candidateId: true,
            meeting: {
              select: {
                id: true,
                startAt: true,
                endAt: true,
                displayTimeZone: true,
              },
            },
          },
        },
      },
    }),
    auth(),
  ]);

  if (!poll) {
    notFound();
  }

  const organizerUserId = session?.user?.id;
  const isOrganizer = organizerUserId === poll.hostId;
  const organizerParticipants = organizerUserId && isOrganizer
    ? await db.pollParticipant.findMany({
        where: {
          pollId: poll.id,
          responseStatus: "RESPONDED",
          poll: { hostId: organizerUserId },
        },
        orderBy: { respondedAt: "asc" },
        select: {
          id: true,
          displayName: true,
          email: true,
          role: true,
          preferences: {
            select: {
              candidateId: true,
              status: true,
              candidate: { select: { startAt: true } },
            },
            orderBy: { candidate: { startAt: "asc" } },
          },
        },
      })
    : [];

  const usesNormalizedVoting = poll.candidates.length > 0;
  const legacyParticipants = Array.from(
    new Set(poll.responses.map((response) => response.participantName)),
  );
  const participantCount = usesNormalizedVoting
    ? poll.participants.length
    : legacyParticipants.length;

  // Format date-times using the active route locale
  const formatSlotTime = (date: Date) =>
    new Intl.DateTimeFormat(locale, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: poll.organizerTimeZone,
    }).format(new Date(date));

  const heatmapSlots = usesNormalizedVoting
    ? poll.candidates.map((candidate) => ({
        slotId: candidate.id,
        formattedTime: formatSlotTime(candidate.startAt),
        votes: candidate.preferences.map((preference) => ({
          participantName: preference.participant.displayName,
          status: preference.status,
        })),
      }))
    : poll.slots.map((slot) => ({
        slotId: slot.id,
        formattedTime: formatSlotTime(slot.startTime),
        votes: slot.availability.map((availability) => ({
          participantName: availability.participantName,
          status: availability.status,
        })),
      }));

  const votingSlots = usesNormalizedVoting
    ? poll.candidates.map((candidate) => ({
        id: candidate.id,
        formattedTime: formatSlotTime(candidate.startAt),
      }))
    : poll.slots.map((slot) => ({
        id: slot.id,
        formattedTime: formatSlotTime(slot.startTime),
      }));

  const isOpenPoll = poll.status === "OPEN";
  const isAcceptingResponses =
    isOpenPoll &&
    (poll.deadlineAt === null || poll.deadlineAt > new Date());

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-10">
      {/* Poll Header */}
      <div className="border-b pb-6 space-y-2">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>Hosted by</span>
          <span className="font-semibold text-foreground">
            {poll.host.name || `@${poll.host.username}`}
          </span>
        </div>
        <h1 className="text-3xl font-bold tracking-tight">{poll.title}</h1>
        {poll.description && (
          <p className="text-muted-foreground text-base">{poll.description}</p>
        )}
        {poll.deadlineAt && poll.status === "OPEN" && (
          <p className="text-sm text-muted-foreground">
            {tVoting("deadline", {
              time: new Intl.DateTimeFormat(locale, {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone: poll.organizerTimeZone,
              }).format(poll.deadlineAt),
              timeZone: poll.organizerTimeZone,
            })}
          </p>
        )}
      </div>

      {poll.finalization && (
        <section className="rounded-2xl border border-emerald-600/30 bg-emerald-600/10 p-6">
          <p className="text-sm font-medium text-emerald-700 dark:text-emerald-300">
            {tVoting("confirmedLabel")}
          </p>
          <h2 className="mt-1 text-xl font-semibold">
            {formatSlotTime(poll.finalization.meeting.startAt)}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {tVoting("confirmedDescription", {
              timeZone: poll.finalization.meeting.displayTimeZone,
            })}
          </p>
        </section>
      )}

      {/* Group Availability Heatmap */}
      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-semibold">{tHeatmap("title")}</h2>
          <p className="text-sm text-muted-foreground">
            {participantCount === 0
              ? tHeatmap("noResponses")
              : tHeatmap("responsesCount", {
                  count: participantCount,
                })}
          </p>
        </div>

        <HeatmapGrid
          slots={heatmapSlots}
          totalParticipants={participantCount || 1}
        />
      </div>

      {isOrganizer && usesNormalizedVoting && (
        <>
          <PollParticipantManager
            pollId={poll.id}
            pollSlug={poll.slug}
            locale={locale}
            editable={isOpenPoll}
            participants={organizerParticipants.map((participant) => ({
              id: participant.id,
              displayName: participant.displayName,
              email: participant.email,
              role: participant.role,
              preferences: participant.preferences.map((preference) => ({
                candidateId: preference.candidateId,
                formattedTime: formatSlotTime(preference.candidate.startAt),
                status: preference.status,
              })),
            }))}
          />
          {isOpenPoll && (
            <PollFinalizationPanel
              pollId={poll.id}
              pollSlug={poll.slug}
              locale={locale}
              candidates={votingSlots}
            />
          )}
        </>
      )}

      {/* Interactive Voting Form */}
      {isAcceptingResponses ? (
        <div className="border rounded-2xl p-6 bg-card space-y-6">
          <div>
            <h2 className="text-xl font-semibold">{tVoting("title")}</h2>
            <p className="text-sm text-muted-foreground">{tVoting("subtitle")}</p>
          </div>

          <PollVotingForm
            pollId={poll.id}
            slots={votingSlots}
            initialParticipant={
              session?.user
                ? {
                    name: session.user.name ?? "",
                    email: session.user.email ?? "",
                  }
                : undefined
            }
          />
        </div>
      ) : (
        <p className="rounded-xl border bg-muted/40 p-4 text-sm text-muted-foreground">
          {tVoting("pollNotOpenError")}
        </p>
      )}
    </div>
  );
}
