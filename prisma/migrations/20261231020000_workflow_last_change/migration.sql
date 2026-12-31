-- Remembers which request changed a draft last, so a repeat of it after a crash
-- is answered instead of applied again. Only adds a column: safe to run while
-- the previous version of the app is still serving.
ALTER TABLE "Workflow" ADD COLUMN "lastChange" JSONB;
