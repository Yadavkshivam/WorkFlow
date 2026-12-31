-- jsonb sorts the keys of an object by their length, so an answer lost the
-- order its fields were designed in. json keeps the text as it was written.
-- Nothing searches inside these columns. Answers saved before keep the order
-- jsonb gave them. Each statement rewrites its table and blocks it meanwhile
-- (seconds for tens of thousands of runs); the previous version of the app
-- works with both types.
ALTER TABLE "WorkflowRun"
  ALTER COLUMN "outputs" TYPE JSON USING "outputs"::json,
  ALTER COLUMN "state" TYPE JSON USING "state"::json,
  ALTER COLUMN "inputs" TYPE JSON USING "inputs"::json;
ALTER TABLE "WorkflowReview" ALTER COLUMN "value" TYPE JSON USING "value"::json;
ALTER TABLE "AppRecord" ALTER COLUMN "data" TYPE JSON USING "data"::json;
