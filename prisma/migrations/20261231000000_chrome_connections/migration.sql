-- A key can belong to one person's Chrome extension. Existing keys keep NULL:
-- they stay workspace API keys and work as before.
ALTER TABLE "WorkspaceApiKey" ADD COLUMN "userId" TEXT;

-- CreateTable
CREATE TABLE "ChromeConnectCode" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "challenge" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChromeConnectCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkspaceApiKey_userId_idx" ON "WorkspaceApiKey"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ChromeConnectCode_codeHash_key" ON "ChromeConnectCode"("codeHash");

-- CreateIndex
CREATE INDEX "ChromeConnectCode_workspaceId_userId_idx" ON "ChromeConnectCode"("workspaceId", "userId");

-- CreateIndex
CREATE INDEX "ChromeConnectCode_expiresAt_idx" ON "ChromeConnectCode"("expiresAt");

-- AddForeignKey
ALTER TABLE "ChromeConnectCode" ADD CONSTRAINT "ChromeConnectCode_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
