-- "revision" changes with every change of the steps, so a save made on an older
-- picture of the workflow is noticed instead of overwriting the newer one.
-- "explanation" keeps what the AI said the tool does. Only adds columns: safe
-- to run while the previous version of the app is still serving.
ALTER TABLE "Workflow" ADD COLUMN "revision" TEXT NOT NULL DEFAULT 'first';
ALTER TABLE "Workflow" ADD COLUMN "explanation" JSONB;
