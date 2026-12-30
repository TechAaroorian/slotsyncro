-- AlterTable
ALTER TABLE "Booking"
ADD COLUMN "idempotencyKey" TEXT,
ADD COLUMN "meetingId" TEXT;

-- Enforce valid booking intervals at the database level
ALTER TABLE "Booking"
ADD CONSTRAINT "Booking_interval_check" CHECK ("endTime" > "startTime");

-- CreateIndex
CREATE UNIQUE INDEX "Booking_idempotencyKey_key" ON "Booking"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "Booking_meetingId_key" ON "Booking"("meetingId");

-- AddForeignKey
ALTER TABLE "Booking"
ADD CONSTRAINT "Booking_meetingId_fkey"
FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
