-- Scheduled auto-send of approved follow-up drafts. Additive only.

-- CreateEnum
CREATE TYPE "DraftSendStatus" AS ENUM ('NONE', 'SCHEDULED', 'SENDING', 'SENT', 'FAILED');

-- AlterTable
ALTER TABLE "FollowUpDraft"
  ADD COLUMN "sendStatus" "DraftSendStatus" NOT NULL DEFAULT 'NONE',
  ADD COLUMN "scheduledSendAt" TIMESTAMP(3),
  ADD COLUMN "scheduledById" TEXT,
  ADD COLUMN "sentAt" TIMESTAMP(3),
  ADD COLUMN "sendError" TEXT;

-- CreateIndex
CREATE INDEX "FollowUpDraft_sendStatus_scheduledSendAt_idx" ON "FollowUpDraft"("sendStatus", "scheduledSendAt");
