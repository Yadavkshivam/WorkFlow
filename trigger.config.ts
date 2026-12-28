import { defineConfig } from "@trigger.dev/sdk/v3";

export default defineConfig({
  // The project ref from the Trigger.dev dashboard (proj_…).
  project: process.env.TRIGGER_PROJECT_REF ?? "nextflow",
  runtime: "node",
  logLevel: "info",
  maxDuration: 300, 
  retries: {
    enabledInDev: true,
    default: {
      maxAttempts: 3,
      minTimeoutInMs: 1000,
      maxTimeoutInMs: 10000,
      factor: 2,
      randomize: true,
    },
  },
  dirs: ["src/trigger"],
  build: {
    // Tasks import app modules guarded by `server-only`, which only loads under
    // the react-server condition (as in Next.js server code).
    conditions: ["react-server"],
    external: ["sharp"],
  },
});
