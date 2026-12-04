-- Workspaces foundation (Day 1).
-- Hand-written so existing rows are preserved: every existing workflow moves to
-- its creator's personal workspace, and run status/scope strings are converted
-- in place to enums instead of being dropped.

-- CreateEnum
CREATE TYPE "WorkspaceRole" AS ENUM ('OWNER', 'ADMIN', 'OPERATOR', 'VIEWER');
CREATE TYPE "RunStatus" AS ENUM ('running', 'success', 'failed', 'partial');
CREATE TYPE "RunScope" AS ENUM ('full', 'partial', 'single');

-- CreateTable
CREATE TABLE "Workspace" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "clerkOrgId" TEXT,
    "personalOwnerId" TEXT,
    "plan" TEXT NOT NULL DEFAULT 'free',
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Workspace_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Member" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "clerkUserId" TEXT NOT NULL,
    "role" "WorkspaceRole" NOT NULL DEFAULT 'OPERATOR',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Member_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Usage" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "invoices" INTEGER NOT NULL DEFAULT 0,
    "leads" INTEGER NOT NULL DEFAULT 0,
    "aiCalls" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Usage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Workspace_slug_key" ON "Workspace"("slug");
CREATE UNIQUE INDEX "Workspace_clerkOrgId_key" ON "Workspace"("clerkOrgId");
CREATE UNIQUE INDEX "Workspace_personalOwnerId_key" ON "Workspace"("personalOwnerId");
CREATE INDEX "Member_clerkUserId_idx" ON "Member"("clerkUserId");
CREATE UNIQUE INDEX "Member_workspaceId_clerkUserId_key" ON "Member"("workspaceId", "clerkUserId");
CREATE INDEX "AuditLog_workspaceId_createdAt_idx" ON "AuditLog"("workspaceId", "createdAt");
CREATE UNIQUE INDEX "Usage_workspaceId_period_key" ON "Usage"("workspaceId", "period");

-- Backfill: one personal workspace (and OWNER membership) per existing workflow creator.
-- The slug formula must match personalWorkspaceSlug() in src/lib/auth/workspace.ts.
INSERT INTO "Workspace" ("id", "name", "slug", "personalOwnerId", "updatedAt")
SELECT gen_random_uuid()::text,
       'Personal workspace',
       'personal-' || left(md5(u."userId"), 10),
       u."userId",
       CURRENT_TIMESTAMP
FROM (
    SELECT "userId" FROM "Workflow"
    UNION
    SELECT "userId" FROM "WorkflowRun"
) AS u;

INSERT INTO "Member" ("id", "workspaceId", "clerkUserId", "role", "updatedAt")
SELECT gen_random_uuid()::text, w."id", w."personalOwnerId", 'OWNER', CURRENT_TIMESTAMP
FROM "Workspace" w
WHERE w."personalOwnerId" IS NOT NULL;

-- Workflow.workspaceId
ALTER TABLE "Workflow" ADD COLUMN "workspaceId" TEXT;
UPDATE "Workflow" wf
SET "workspaceId" = ws."id"
FROM "Workspace" ws
WHERE ws."personalOwnerId" = wf."userId";
ALTER TABLE "Workflow" ALTER COLUMN "workspaceId" SET NOT NULL;

-- WorkflowRun.workspaceId follows its workflow
ALTER TABLE "WorkflowRun" ADD COLUMN "workspaceId" TEXT;
UPDATE "WorkflowRun" r
SET "workspaceId" = wf."workspaceId"
FROM "Workflow" wf
WHERE wf."id" = r."workflowId";
ALTER TABLE "WorkflowRun" ALTER COLUMN "workspaceId" SET NOT NULL;

-- Runs keep their outputs and executed definition from now on
ALTER TABLE "WorkflowRun" ADD COLUMN "outputs" JSONB,
ADD COLUMN "definition" JSONB;

-- Convert free-text status/scope to enums in place. Unknown legacy values fall
-- back to 'failed' / 'full' rather than aborting the migration.
ALTER TABLE "WorkflowRun" ALTER COLUMN "status" TYPE "RunStatus" USING (
    CASE WHEN "status" IN ('running', 'success', 'failed', 'partial')
         THEN "status" ELSE 'failed' END
)::"RunStatus";
ALTER TABLE "WorkflowRun" ALTER COLUMN "scope" TYPE "RunScope" USING (
    CASE WHEN "scope" IN ('full', 'partial', 'single')
         THEN "scope" ELSE 'full' END
)::"RunScope";

CREATE INDEX "Workflow_workspaceId_updatedAt_idx" ON "Workflow"("workspaceId", "updatedAt");
CREATE INDEX "WorkflowRun_workspaceId_startedAt_idx" ON "WorkflowRun"("workspaceId", "startedAt");

-- AddForeignKey
ALTER TABLE "Member" ADD CONSTRAINT "Member_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Usage" ADD CONSTRAINT "Usage_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Workflow" ADD CONSTRAINT "Workflow_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkflowRun" ADD CONSTRAINT "WorkflowRun_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
