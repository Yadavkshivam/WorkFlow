-- The version before the last change by the AI, so the Chrome extension can
-- undo it without ever holding the graph.
ALTER TABLE "Workflow" ADD COLUMN "undo" JSONB;
