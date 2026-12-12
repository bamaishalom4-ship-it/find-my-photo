import { CSRF_COOKIE, CSRF_HEADER } from "@/config/app";
import { getEnv } from "@/config/env";
import { generateSecureToken, signHmac, verifyHmac } from "./crypto";
import { AppError } from "./errors";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function createCsrfTokenPair(): { token: string; cookieValue: string } {
  const raw = generateSecureToken(24);
  const sig = signHmac(raw, getEnv().CSRF_SECRET);
  const combined = `${raw}.${sig}`;
  return { token: combined, cookieValue: combined };
}

export function isValidCsrfToken(token: string | null | undefined): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  return verifyHmac(parts[0], parts[1], getEnv().CSRF_SECRET);
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  if (!cookieHeader) return {};
  const map: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    map[key] = decodeURIComponent(val);
  }
  return map;
}

/**
 * Verifies CSRF protection on state-changing routes:
 * 1. Validates Origin / Referer header matches APP_URL origin (blocks cross-site form/fetch posts).
 * 2. When a CSRF cookie is present, requires matching valid x-csrf-token header.
 */
export function assertCsrfProtection(request: Request): void {
  if (SAFE_METHODS.has(request.method.toUpperCase())) {
    return;
  }

  const expectedOrigin = new URL(getEnv().APP_URL).origin;
  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");

  if (origin && origin !== expectedOrigin) {
    throw new AppError(403, "CSRF_ORIGIN_MISMATCH", "Cross-origin request rejected.");
  }

  if (!origin && referer) {
    let refererOrigin: string | null = null;
    try {
      refererOrigin = new URL(referer).origin;
    } catch {
      throw new AppError(403, "CSRF_REFERER_INVALID", "Invalid request referer.");
    }
    if (refererOrigin !== expectedOrigin) {
      throw new AppError(403, "CSRF_REFERER_MISMATCH", "Cross-origin request rejected.");
    }
  }

  const cookies = parseCookies(request.headers.get("cookie"));
  const csrfCookie = cookies[CSRF_COOKIE];
  const csrfHeader = request.headers.get(CSRF_HEADER);

  if (csrfCookie) {
    if (!csrfHeader || csrfHeader !== csrfCookie || !isValidCsrfToken(csrfHeader)) {
      throw new AppError(403, "CSRF_TOKEN_INVALID", "Invalid or missing CSRF token.");
    }
  } else if (!origin && !referer) {
    // Reject browserless cross-site state changes without Origin/Referer unless carrying a valid CSRF header
    if (!isValidCsrfToken(csrfHeader)) {
      throw new AppError(
        403,
        "CSRF_MISSING",
        "Request origin or CSRF token is required."
      );
    }
  }
}
