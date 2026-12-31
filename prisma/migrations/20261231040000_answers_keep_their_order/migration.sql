-- jsonb sorts the keys of an object by their length, so an answer lost the
-- order its fields were designed in. json keeps the text as it was written.
-- Nothing searches inside these columns. Answers saved before keep the order
-- jsonb gave them.
--
-- NOT like the other migrations: each statement writes its whole table anew,
-- photos in "definition" included, and nobody can read or write that table
-- meanwhile. Read "Updating" in docs/DEPLOYMENT.md first.
--
-- Everything is one transaction, so it happens whole or not at all. When a
-- table is in use for more than 10 seconds it gives up, instead of making every
-- later request wait behind it. The large table comes last: by then the locks
-- of the small ones were possible.
SET lock_timeout = '10s';
ALTER TABLE "WorkflowReview" ALTER COLUMN "value" TYPE JSON USING "value"::json;
ALTER TABLE "AppRecord" ALTER COLUMN "data" TYPE JSON USING "data"::json;
ALTER TABLE "WorkflowRun"
  ALTER COLUMN "outputs" TYPE JSON USING "outputs"::json,
  ALTER COLUMN "state" TYPE JSON USING "state"::json,
  ALTER COLUMN "inputs" TYPE JSON USING "inputs"::json;
RESET lock_timeout;
