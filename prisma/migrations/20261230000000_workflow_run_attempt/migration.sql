-- Lets a worker see that its run was failed or retried since it was queued.
ALTER TABLE "WorkflowRun" ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 0;
