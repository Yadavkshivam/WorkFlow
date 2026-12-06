-- Published workflow apps: a workflow becomes a sidebar section with frozen versions.
-- AlterTable
ALTER TABLE "WorkflowRun" ADD COLUMN     "appVersionId" TEXT,
ADD COLUMN     "inputs" JSONB;

-- CreateTable
CREATE TABLE "WorkflowApp" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "icon" TEXT NOT NULL DEFAULT 'sparkles',
    "layout" TEXT NOT NULL DEFAULT 'form_result',
    "sidebarOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "currentVersionId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowApp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowAppVersion" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "nodes" JSONB NOT NULL,
    "edges" JSONB NOT NULL,
    "inputSchema" JSONB NOT NULL,
    "publishedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowAppVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowApp_workflowId_key" ON "WorkflowApp"("workflowId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowApp_currentVersionId_key" ON "WorkflowApp"("currentVersionId");

-- CreateIndex
CREATE INDEX "WorkflowApp_workspaceId_isActive_sidebarOrder_idx" ON "WorkflowApp"("workspaceId", "isActive", "sidebarOrder");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowApp_workspaceId_slug_key" ON "WorkflowApp"("workspaceId", "slug");

-- CreateIndex
CREATE INDEX "WorkflowAppVersion_workspaceId_idx" ON "WorkflowAppVersion"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowAppVersion_appId_version_key" ON "WorkflowAppVersion"("appId", "version");

-- CreateIndex
CREATE INDEX "WorkflowRun_appVersionId_startedAt_idx" ON "WorkflowRun"("appVersionId", "startedAt");

-- AddForeignKey
ALTER TABLE "WorkflowRun" ADD CONSTRAINT "WorkflowRun_appVersionId_fkey" FOREIGN KEY ("appVersionId") REFERENCES "WorkflowAppVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowApp" ADD CONSTRAINT "WorkflowApp_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowApp" ADD CONSTRAINT "WorkflowApp_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowApp" ADD CONSTRAINT "WorkflowApp_currentVersionId_fkey" FOREIGN KEY ("currentVersionId") REFERENCES "WorkflowAppVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowAppVersion" ADD CONSTRAINT "WorkflowAppVersion_appId_fkey" FOREIGN KEY ("appId") REFERENCES "WorkflowApp"("id") ON DELETE CASCADE ON UPDATE CASCADE;

