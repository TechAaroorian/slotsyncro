-- CreateEnum
CREATE TYPE "WorkspaceType" AS ENUM ('PERSONAL', 'TEAM');

-- CreateEnum
CREATE TYPE "WorkspaceRole" AS ENUM ('OWNER', 'ADMIN', 'MEMBER');

-- CreateEnum
CREATE TYPE "PollStatus" AS ENUM ('DRAFT', 'OPEN', 'FINALIZED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PollAccess" AS ENUM ('OPEN_LINK', 'INVITATION_ONLY');

-- CreateEnum
CREATE TYPE "PollParticipantRole" AS ENUM ('REQUIRED', 'OPTIONAL');

-- CreateEnum
CREATE TYPE "PollResponseStatus" AS ENUM ('PENDING', 'RESPONDED');

-- CreateEnum
CREATE TYPE "MeetingOrigin" AS ENUM ('POLL', 'DIRECT_BOOKING');

-- CreateEnum
CREATE TYPE "MeetingStatus" AS ENUM ('CONFIRMED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MeetingParticipantRole" AS ENUM ('HOST', 'REQUIRED', 'OPTIONAL');

-- CreateEnum
CREATE TYPE "MeetingEventType" AS ENUM ('SCHEDULED', 'CANCELLED', 'RESCHEDULED');

-- AlterTable
ALTER TABLE "Poll" ADD COLUMN     "access" "PollAccess" NOT NULL DEFAULT 'OPEN_LINK',
ADD COLUMN     "deadlineAt" TIMESTAMP(3),
ADD COLUMN     "durationMinutes" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN     "organizerTimeZone" TEXT NOT NULL DEFAULT 'UTC',
ADD COLUMN     "status" "PollStatus" NOT NULL DEFAULT 'OPEN',
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "workspaceId" TEXT;

ALTER TABLE "Poll"
ADD CONSTRAINT "Poll_durationMinutes_check" CHECK ("durationMinutes" > 0);

-- CreateTable
CREATE TABLE "Workspace" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "WorkspaceType" NOT NULL DEFAULT 'PERSONAL',
    "personalOwnerUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Workspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceMembership" (
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "WorkspaceRole" NOT NULL DEFAULT 'MEMBER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceMembership_pkey" PRIMARY KEY ("workspaceId","userId")
);

-- CreateTable
CREATE TABLE "PollCandidate" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PollCandidate_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "PollCandidate"
ADD CONSTRAINT "PollCandidate_interval_check" CHECK ("endAt" > "startAt");

-- CreateTable
CREATE TABLE "PollParticipant" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "userId" TEXT,
    "displayName" TEXT NOT NULL,
    "email" TEXT,
    "role" "PollParticipantRole" NOT NULL DEFAULT 'REQUIRED',
    "responseStatus" "PollResponseStatus" NOT NULL DEFAULT 'PENDING',
    "respondedAt" TIMESTAMP(3),
    "editTokenHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PollParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PollPreference" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "status" "AvailabilityStatus" NOT NULL DEFAULT 'YES',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PollPreference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Meeting" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "origin" "MeetingOrigin" NOT NULL,
    "status" "MeetingStatus" NOT NULL DEFAULT 'CONFIRMED',
    "titleSnapshot" TEXT NOT NULL,
    "descriptionSnapshot" TEXT,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "displayTimeZone" TEXT NOT NULL,
    "locationType" TEXT,
    "locationValue" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Meeting_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Meeting"
ADD CONSTRAINT "Meeting_interval_check" CHECK ("endAt" > "startAt");

-- CreateTable
CREATE TABLE "MeetingParticipant" (
    "id" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "pollParticipantId" TEXT,
    "userId" TEXT,
    "role" "MeetingParticipantRole" NOT NULL,
    "displayNameSnapshot" TEXT NOT NULL,
    "emailSnapshot" TEXT,

    CONSTRAINT "MeetingParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeetingEvent" (
    "id" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "type" "MeetingEventType" NOT NULL,
    "actorUserId" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB,

    CONSTRAINT "MeetingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PollFinalization" (
    "pollId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "finalizedByUserId" TEXT NOT NULL,
    "finalizedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recommendationSnapshot" JSONB,

    CONSTRAINT "PollFinalization_pkey" PRIMARY KEY ("pollId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Workspace_personalOwnerUserId_key" ON "Workspace"("personalOwnerUserId");

-- CreateIndex
CREATE INDEX "WorkspaceMembership_userId_idx" ON "WorkspaceMembership"("userId");

-- CreateIndex
CREATE INDEX "PollCandidate_pollId_startAt_idx" ON "PollCandidate"("pollId", "startAt");

-- CreateIndex
CREATE UNIQUE INDEX "PollCandidate_pollId_startAt_endAt_key" ON "PollCandidate"("pollId", "startAt", "endAt");

-- CreateIndex
CREATE UNIQUE INDEX "PollCandidate_id_pollId_key" ON "PollCandidate"("id", "pollId");

-- CreateIndex
CREATE UNIQUE INDEX "PollParticipant_editTokenHash_key" ON "PollParticipant"("editTokenHash");

-- CreateIndex
CREATE INDEX "PollParticipant_pollId_responseStatus_idx" ON "PollParticipant"("pollId", "responseStatus");

-- CreateIndex
CREATE INDEX "PollParticipant_userId_idx" ON "PollParticipant"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "PollParticipant_id_pollId_key" ON "PollParticipant"("id", "pollId");

-- CreateIndex
CREATE UNIQUE INDEX "PollParticipant_pollId_userId_key" ON "PollParticipant"("pollId", "userId");

-- CreateIndex
CREATE INDEX "PollPreference_pollId_candidateId_idx" ON "PollPreference"("pollId", "candidateId");

-- CreateIndex
CREATE UNIQUE INDEX "PollPreference_participantId_candidateId_key" ON "PollPreference"("participantId", "candidateId");

-- CreateIndex
CREATE INDEX "Meeting_workspaceId_startAt_idx" ON "Meeting"("workspaceId", "startAt");

-- CreateIndex
CREATE INDEX "Meeting_status_startAt_idx" ON "Meeting"("status", "startAt");

-- CreateIndex
CREATE INDEX "MeetingParticipant_userId_meetingId_idx" ON "MeetingParticipant"("userId", "meetingId");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingParticipant_meetingId_pollParticipantId_key" ON "MeetingParticipant"("meetingId", "pollParticipantId");

-- CreateIndex
CREATE INDEX "MeetingEvent_meetingId_occurredAt_idx" ON "MeetingEvent"("meetingId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "PollFinalization_meetingId_key" ON "PollFinalization"("meetingId");

-- CreateIndex
CREATE INDEX "PollFinalization_candidateId_pollId_idx" ON "PollFinalization"("candidateId", "pollId");

-- CreateIndex
CREATE INDEX "PollFinalization_finalizedByUserId_idx" ON "PollFinalization"("finalizedByUserId");

-- CreateIndex
CREATE INDEX "Poll_workspaceId_status_idx" ON "Poll"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "Poll_hostId_status_idx" ON "Poll"("hostId", "status");

-- AddForeignKey
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_personalOwnerUserId_fkey" FOREIGN KEY ("personalOwnerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceMembership" ADD CONSTRAINT "WorkspaceMembership_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceMembership" ADD CONSTRAINT "WorkspaceMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Poll" ADD CONSTRAINT "Poll_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollCandidate" ADD CONSTRAINT "PollCandidate_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "Poll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollParticipant" ADD CONSTRAINT "PollParticipant_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "Poll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollParticipant" ADD CONSTRAINT "PollParticipant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollPreference" ADD CONSTRAINT "PollPreference_participantId_pollId_fkey" FOREIGN KEY ("participantId", "pollId") REFERENCES "PollParticipant"("id", "pollId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollPreference" ADD CONSTRAINT "PollPreference_candidateId_pollId_fkey" FOREIGN KEY ("candidateId", "pollId") REFERENCES "PollCandidate"("id", "pollId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingParticipant" ADD CONSTRAINT "MeetingParticipant_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingParticipant" ADD CONSTRAINT "MeetingParticipant_pollParticipantId_fkey" FOREIGN KEY ("pollParticipantId") REFERENCES "PollParticipant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingParticipant" ADD CONSTRAINT "MeetingParticipant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingEvent" ADD CONSTRAINT "MeetingEvent_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingEvent" ADD CONSTRAINT "MeetingEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollFinalization" ADD CONSTRAINT "PollFinalization_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "Poll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollFinalization" ADD CONSTRAINT "PollFinalization_candidateId_pollId_fkey" FOREIGN KEY ("candidateId", "pollId") REFERENCES "PollCandidate"("id", "pollId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollFinalization" ADD CONSTRAINT "PollFinalization_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollFinalization" ADD CONSTRAINT "PollFinalization_finalizedByUserId_fkey" FOREIGN KEY ("finalizedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
