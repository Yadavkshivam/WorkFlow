-- Workflow apps platform: paused runs and reviews, record store, test cases, API keys, schedules.
-- AlterEnum
ALTER TYPE "RunStatus" ADD VALUE 'waiting';

-- AlterTable
ALTER TABLE "WorkflowRun" ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'canvas',
ADD COLUMN     "state" JSONB,
ADD COLUMN     "testCaseId" TEXT;

-- AlterTable
ALTER TABLE "WorkflowApp" ADD COLUMN     "apiEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "mcpEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "nextScheduledAt" TIMESTAMP(3),
ADD COLUMN     "scheduleInputs" JSONB,
ADD COLUMN     "scheduleInterval" TEXT;

-- CreateTable
CREATE TABLE "WorkflowReview" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "instructions" TEXT,
    "value" JSONB,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppRecord" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "runId" TEXT,
    "collection" TEXT NOT NULL DEFAULT 'records',
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppTestCase" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "inputs" JSONB NOT NULL,
    "expectations" JSONB NOT NULL DEFAULT '[]',
    "lastRunId" TEXT,
    "lastStatus" TEXT,
    "lastDetails" JSONB,
    "lastRunAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppTestCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceApiKey" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceApiKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkflowReview_workspaceId_status_createdAt_idx" ON "WorkflowReview"("workspaceId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowReview_runId_nodeId_key" ON "WorkflowReview"("runId", "nodeId");

-- CreateIndex
CREATE INDEX "AppRecord_workspaceId_workflowId_createdAt_idx" ON "AppRecord"("workspaceId", "workflowId", "createdAt");

-- CreateIndex
CREATE INDEX "AppTestCase_appId_idx" ON "AppTestCase"("appId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceApiKey_keyHash_key" ON "WorkspaceApiKey"("keyHash");

-- CreateIndex
CREATE INDEX "WorkspaceApiKey_workspaceId_idx" ON "WorkspaceApiKey"("workspaceId");

-- CreateIndex
CREATE INDEX "WorkflowApp_nextScheduledAt_idx" ON "WorkflowApp"("nextScheduledAt");

-- AddForeignKey
ALTER TABLE "WorkflowReview" ADD CONSTRAINT "WorkflowReview_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowReview" ADD CONSTRAINT "WorkflowReview_runId_fkey" FOREIGN KEY ("runId") REFERENCES "WorkflowRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppRecord" ADD CONSTRAINT "AppRecord_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppTestCase" ADD CONSTRAINT "AppTestCase_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppTestCase" ADD CONSTRAINT "AppTestCase_appId_fkey" FOREIGN KEY ("appId") REFERENCES "WorkflowApp"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceApiKey" ADD CONSTRAINT "WorkspaceApiKey_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

