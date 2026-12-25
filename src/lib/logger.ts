import * as Sentry from "@sentry/nextjs";

// Structured logger for server code.
// - Production: one JSON object per line (time, level, msg, context), ready for
//   any log drain (Vercel, Datadog, Loki). Development: readable single lines.
// - Values under secret-looking keys are redacted before they are written.
// - error() also reports to Sentry when it is configured (a no-op otherwise).
// Use logger.child({ workspaceId, requestId }) to tag every line of a request.

type Level = "debug" | "info" | "warn" | "error";
type Context = Record<string, unknown>;

const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const SECRET_KEY = /secret|token|password|passwd|authorization|cookie|api[_-]?key|signature/i;
const MAX_DEPTH = 5;

function threshold(): number {
  const configured = (process.env.LOG_LEVEL ?? "").toLowerCase() as Level;
  if (configured in LEVELS) return LEVELS[configured];
  return process.env.NODE_ENV === "production" ? LEVELS.info : LEVELS.debug;
}

export function serializeError(error: Error) {
  const code = (error as { code?: unknown }).code;
  return {
    name: error.name,
    message: error.message,
    ...(code !== undefined ? { code } : {}),
    stack: error.stack,
  };
}

// Makes values safe to JSON-encode: errors become objects, secrets are
// redacted, cycles and very deep nesting are cut.
export function sanitize(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value instanceof Error) return serializeError(value);
  if (typeof value === "bigint") return value.toString();
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  if (depth >= MAX_DEPTH) return "[Truncated]";
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => sanitize(item, depth + 1, seen));
  if (value instanceof Date) return value.toISOString();
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = SECRET_KEY.test(key) ? "[Redacted]" : sanitize(item, depth + 1, seen);
  }
  return out;
}

// Accepts the old call style logger.error("label", errorOrData) as well as
// a plain context object.
function toContext(detail: unknown): Context {
  if (detail === undefined || detail === null || detail === "") return {};
  if (detail instanceof Error) return { err: serializeError(detail) };
  if (typeof detail === "object" && !Array.isArray(detail)) return sanitize(detail) as Context;
  return { detail: sanitize(detail) };
}

function write(level: Level, message: string, context: Context) {
  if (LEVELS[level] < threshold()) return;
  const stream = level === "error" ? console.error : level === "warn" ? console.warn : console.log;

  if (process.env.NODE_ENV === "production") {
    stream(JSON.stringify({ time: new Date().toISOString(), level, msg: message, ...context }));
  } else {
    const extra = Object.keys(context).length ? ` ${JSON.stringify(context)}` : "";
    stream(`[${level.toUpperCase()}] ${message}${extra}`);
  }
}

export type Logger = {
  debug: (message: string, detail?: unknown) => void;
  info: (message: string, detail?: unknown) => void;
  warn: (message: string, detail?: unknown) => void;
  error: (message: string, detail?: unknown) => void;
  child: (context: Context) => Logger;
};

function createLogger(base: Context): Logger {
  const log = (level: Level) => (message: string, detail?: unknown) => {
    const context = { ...base, ...toContext(detail) };
    write(level, message, context);
    if (level === "error") {
      const error = detail instanceof Error ? detail : findError(detail);
      Sentry.withScope((scope) => {
        scope.setExtras(context);
        if (typeof base.workspaceId === "string") scope.setTag("workspaceId", base.workspaceId);
        if (error) scope.setExtra("message", message);
        if (error) Sentry.captureException(error);
        else Sentry.captureMessage(message, "error");
      });
    }
  };
  return {
    debug: log("debug"),
    info: log("info"),
    warn: log("warn"),
    error: log("error"),
    child: (context) => createLogger({ ...base, ...(sanitize(context) as Context) }),
  };
}

function findError(detail: unknown): Error | null {
  if (!detail || typeof detail !== "object") return null;
  for (const value of Object.values(detail)) if (value instanceof Error) return value;
  return null;
}

export const logger = createLogger({});
