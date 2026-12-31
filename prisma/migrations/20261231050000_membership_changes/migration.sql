-- What Clerk's webhook said last about a person in a team, or about their
-- account ("clerkOrgId" is then empty). A session token stays valid for a minute
-- after such a change; with this, an older token can't bring back a removed
-- member or an old role. Only adds a table: safe while the previous version of
-- the app is still serving.
CREATE TABLE "MembershipChange" (
    "clerkOrgId" TEXT NOT NULL,
    "clerkUserId" TEXT NOT NULL,
    "role" "WorkspaceRole",
    "changedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MembershipChange_pkey" PRIMARY KEY ("clerkOrgId", "clerkUserId")
);
CREATE INDEX "MembershipChange_changedAt_idx" ON "MembershipChange"("changedAt");
