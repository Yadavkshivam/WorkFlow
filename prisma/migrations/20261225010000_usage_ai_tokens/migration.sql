-- AI token counts per workspace per month (for the usage and cost view).
ALTER TABLE "Usage" ADD COLUMN "aiInputTokens" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Usage" ADD COLUMN "aiOutputTokens" INTEGER NOT NULL DEFAULT 0;
