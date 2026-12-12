type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_PATTERN =
  /secret|token|password|passwd|pin|selfie|faceid|face_id|phone|email|authorization|cookie|apikey|api_key|totp|bank|account|signature|webhook|private|credential/i;

const EMAIL_VALUE_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_VALUE_PATTERN = /(\+?\d[\d\s-]{8,16}\d)/g;

export function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;

  if (typeof value === "string") {
    return value
      .replace(EMAIL_VALUE_PATTERN, "[REDACTED_EMAIL]")
      .replace(PHONE_VALUE_PATTERN, "[REDACTED_PHONE]");
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: sanitizeValue(value.message, depth + 1),
    };
  }

  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return `[BINARY:${value.byteLength}B]`;
  }

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1));
  }

  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = sanitizeValue(val, depth + 1);
      }
    }
    return out;
  }

  return String(value);
}

function getConfiguredLevel(): LogLevel {
  const raw = process.env.LOG_LEVEL;
  if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error") {
    return raw;
  }
  return "info";
}

export type ErrorReporter = (error: unknown, context?: Record<string, unknown>) => void;

let errorReporter: ErrorReporter | null = null;

export function setErrorReporter(reporter: ErrorReporter | null): void {
  errorReporter = reporter;
}

export function reportError(error: unknown, context?: Record<string, unknown>): void {
  const safeContext = context ? (sanitizeValue(context) as Record<string, unknown>) : undefined;
  logger.error("unhandled_error", {
    error: sanitizeValue(error),
    ...safeContext,
  });
  if (errorReporter) {
    try {
      errorReporter(error, safeContext);
    } catch {
      // Never allow error tracking hook failures to crash the request path.
    }
  }
}

function emit(level: LogLevel, event: string, data?: Record<string, unknown>): void {
  if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[getConfiguredLevel()]) {
    return;
  }
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(data ? (sanitizeValue(data) as Record<string, unknown>) : {}),
  };
  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  debug: (event: string, data?: Record<string, unknown>) => emit("debug", event, data),
  info: (event: string, data?: Record<string, unknown>) => emit("info", event, data),
  warn: (event: string, data?: Record<string, unknown>) => emit("warn", event, data),
  error: (event: string, data?: Record<string, unknown>) => emit("error", event, data),
};
