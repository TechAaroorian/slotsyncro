import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import {
  ArrowRight,
  CalendarCheck,
  Clock,
  Link as LinkIcon,
  Users,
  Vote,
} from "lucide-react";
import { auth } from "@/auth";
import { db } from "@repo/db";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { localizedPath } from "@/lib/navigation";

export default async function DashboardPage({
  params,
}: PageProps<"/[locale]/dashboard">) {
  const { locale } = await params;
  const session = await auth();

  if (!session?.user?.id) {
    redirect(localizedPath(locale, "/"));
  }

  const [
    user,
    activeEventTypes,
    availabilityDays,
    upcomingBookings,
    pollCount,
    recentPolls,
  ] =
    await Promise.all([
      db.user.findUnique({
        where: { id: session.user.id },
        select: { name: true, timeZone: true },
      }),
      db.eventType.count({
        where: { userId: session.user.id, isArchived: false },
      }),
      db.userAvailability.count({ where: { userId: session.user.id } }),
      db.booking.count({
        where: {
          hostId: session.user.id,
          startTime: { gte: new Date() },
          status: { not: "CANCELLED" },
        },
      }),
      db.poll.count({ where: { hostId: session.user.id } }),
      db.poll.findMany({
        where: { hostId: session.user.id },
        orderBy: { updatedAt: "desc" },
        take: 5,
        select: {
          id: true,
          slug: true,
          title: true,
          status: true,
          organizerTimeZone: true,
          updatedAt: true,
          participants: {
            where: { responseStatus: "RESPONDED" },
            select: { id: true },
          },
          _count: {
            select: {
              participants: true,
              candidates: true,
              responses: true,
              slots: true,
            },
          },
          finalization: {
            select: {
              meeting: { select: { startAt: true } },
            },
          },
        },
      }),
    ]);

  if (!user) {
    redirect(localizedPath(locale, "/"));
  }

  const t = await getTranslations("Dashboard");
  const firstName = user.name?.split(" ")[0] ?? t("fallbackName");
  const readiness = [
    {
      complete: availabilityDays > 0,
      label: t("readiness.availability"),
      href: localizedPath(locale, "/availability"),
    },
    {
      complete: activeEventTypes > 0,
      label: t("readiness.eventType"),
      href: localizedPath(locale, "/event-types"),
    },
  ];
  const completedSteps = readiness.filter((step) => step.complete).length;

  const summaries = [
    {
      label: t("summary.eventTypes"),
      value: activeEventTypes,
      icon: LinkIcon,
      href: localizedPath(locale, "/event-types"),
    },
    {
      label: t("summary.availabilityDays"),
      value: availabilityDays,
      icon: Clock,
      href: localizedPath(locale, "/availability"),
    },
    {
      label: t("summary.upcomingBookings"),
      value: upcomingBookings,
      icon: CalendarCheck,
      href: localizedPath(locale, "/bookings"),
    },
    {
      label: t("summary.polls"),
      value: pollCount,
      icon: Vote,
      href: localizedPath(locale, "/create-poll"),
    },
  ];

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Badge variant="outline">{user.timeZone}</Badge>
        <h1 className="text-3xl font-bold tracking-tight">
          {t("greeting", { name: firstName })}
        </h1>
        <p className="text-muted-foreground">{t("subtitle")}</p>
      </div>

      <section aria-labelledby="summary-heading" className="space-y-4">
        <h2 id="summary-heading" className="text-xl font-semibold">
          {t("summary.title")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {summaries.map((summary) => (
            <Link key={summary.label} href={summary.href}>
              <Card className="h-full transition-colors hover:border-primary/50">
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-sm font-medium">
                    {summary.label}
                  </CardTitle>
                  <summary.icon className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <p className="text-3xl font-bold">{summary.value}</p>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      </section>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>{t("readiness.title")}</CardTitle>
              <CardDescription>{t("readiness.description")}</CardDescription>
            </div>
            <Badge>{t("readiness.progress", { completed: completedSteps })}</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {readiness.map((step) => (
            <div
              key={step.label}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
            >
              <div>
                <p className="font-medium">{step.label}</p>
                <p className="text-sm text-muted-foreground">
                  {step.complete
                    ? t("readiness.complete")
                    : t("readiness.incomplete")}
                </p>
              </div>
              <Link
                href={step.href}
                className={buttonVariants({
                  variant: step.complete ? "outline" : "default",
                  size: "sm",
                })}
              >
                {step.complete ? t("readiness.review") : t("readiness.configure")}
              </Link>
            </div>
          ))}
        </CardContent>
      </Card>

      <section aria-labelledby="recent-polls-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="recent-polls-heading" className="text-xl font-semibold">
              {t("recentPolls.title")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t("recentPolls.description")}
            </p>
          </div>
          <Link
            href={localizedPath(locale, "/create-poll")}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            {t("recentPolls.create")}
          </Link>
        </div>

        {recentPolls.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center">
              <p className="font-medium">{t("recentPolls.emptyTitle")}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("recentPolls.emptyDescription")}
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {recentPolls.map((poll) => {
              const statusVariant =
                poll.status === "OPEN"
                  ? "default"
                  : poll.status === "CANCELLED" || poll.status === "EXPIRED"
                    ? "destructive"
                    : "secondary";
              const usesNormalizedPoll = poll._count.candidates > 0;
              const legacyResponseCount =
                poll._count.slots > 0
                  ? Math.floor(poll._count.responses / poll._count.slots)
                  : 0;
              const responseCount = usesNormalizedPoll
                ? poll.participants.length
                : legacyResponseCount;
              const totalParticipants = usesNormalizedPoll
                ? poll._count.participants
                : legacyResponseCount;
              const candidateCount = usesNormalizedPoll
                ? poll._count.candidates
                : poll._count.slots;
              const confirmedTime = poll.finalization
                ? new Intl.DateTimeFormat(locale, {
                    dateStyle: "medium",
                    timeStyle: "short",
                    timeZone: poll.organizerTimeZone,
                  }).format(poll.finalization.meeting.startAt)
                : null;

              return (
                <Card key={poll.id}>
                  <CardHeader>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <CardTitle>{poll.title}</CardTitle>
                        <CardDescription>
                          {confirmedTime
                            ? t("recentPolls.confirmedFor", {
                                time: confirmedTime,
                              })
                            : t("recentPolls.updated", {
                                date: new Intl.DateTimeFormat(locale, {
                                  dateStyle: "medium",
                                }).format(poll.updatedAt),
                              })}
                        </CardDescription>
                      </div>
                      <Badge variant={statusVariant}>
                        {t(`recentPolls.status.${poll.status}`)}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <Users aria-hidden="true" className="h-4 w-4" />
                      {t("recentPolls.responses", {
                        responded: responseCount,
                        total: totalParticipants,
                      })}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Clock aria-hidden="true" className="h-4 w-4" />
                      {t("recentPolls.candidates", {
                        count: candidateCount,
                      })}
                    </span>
                  </CardContent>
                  <CardFooter className="justify-end">
                    <Link
                      href={localizedPath(locale, `/poll/${poll.slug}`)}
                      className={buttonVariants({ variant: "ghost", size: "sm" })}
                    >
                      {t("recentPolls.manage")}
                      <ArrowRight aria-hidden="true" className="h-4 w-4" />
                    </Link>
                  </CardFooter>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <div className="flex flex-wrap gap-3">
        <Link
          href={localizedPath(locale, "/event-types")}
          className={buttonVariants()}
        >
          {t("actions.directScheduling")}
        </Link>
        <Link
          href={localizedPath(locale, "/create-poll")}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("actions.createPoll")}
        </Link>
      </div>
    </div>
  );
}
