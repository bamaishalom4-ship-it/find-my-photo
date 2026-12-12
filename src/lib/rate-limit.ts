export interface RateLimitConfig {
  limit: number;
  windowMs: number;
  lockoutMs?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  lockedOut: boolean;
}

interface Bucket {
  count: number;
  resetAt: number;
  lockedUntil?: number;
}

const buckets = new Map<string, Bucket>();

export function checkRateLimit(
  key: string,
  config: RateLimitConfig,
  nowMs = Date.now()
): RateLimitResult {
  const existing = buckets.get(key);

  if (existing?.lockedUntil && existing.lockedUntil > nowMs) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil((existing.lockedUntil - nowMs) / 1000),
      lockedOut: true,
    };
  }

  if (!existing || existing.resetAt <= nowMs) {
    buckets.set(key, {
      count: 1,
      resetAt: nowMs + config.windowMs,
    });
    return {
      allowed: true,
      remaining: Math.max(0, config.limit - 1),
      retryAfterSeconds: 0,
      lockedOut: false,
    };
  }

  if (existing.count >= config.limit) {
    if (config.lockoutMs) {
      existing.lockedUntil = nowMs + config.lockoutMs;
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(config.lockoutMs / 1000),
        lockedOut: true,
      };
    }
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil((existing.resetAt - nowMs) / 1000),
      lockedOut: false,
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, config.limit - existing.count),
    retryAfterSeconds: 0,
    lockedOut: false,
  };
}

export function resetRateLimit(key?: string): void {
  if (key) {
    buckets.delete(key);
  } else {
    buckets.clear();
  }
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  return request.headers.get("x-real-ip") || "127.0.0.1";
}
