-- Records remember the Save Record step that wrote them (one per step per run).
-- AlterTable
ALTER TABLE "AppRecord" ADD COLUMN     "nodeId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "AppRecord_runId_nodeId_key" ON "AppRecord"("runId", "nodeId");

