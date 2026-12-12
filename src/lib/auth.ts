import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import {
  CSRF_COOKIE,
  EMAIL_VERIFY_TTL_HOURS,
  PASSWORD_RESET_TTL_HOURS,
  PHOTOGRAPHER_SESSION_COOKIE,
  SESSION_TTL_DAYS,
} from "@/config/app";
import { getEnv } from "@/config/env";
import { prisma } from "./db";
import {
  generateSecureToken,
  sha256Hex,
} from "./crypto";
import { createCsrfTokenPair } from "./csrf";
import { AppError } from "./errors";
import { t } from "@/i18n";

export interface AuthenticatedPhotographer {
  userId: string;
  sessionId: string;
  email: string;
  role: "PHOTOGRAPHER" | "ADMIN";
  emailVerifiedAt: Date | null;
  totpEnabled: boolean;
  studioName: string | null;
  studioSlug: string | null;
}

export function getSessionCookieOptions(expiresAt: Date) {
  const isProd = getEnv().NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax" as const,
    path: "/",
    expires: expiresAt,
  };
}

export function attachSessionCookies(
  response: NextResponse,
  rawSessionToken: string,
  expiresAt: Date
): string {
  const isProd = getEnv().NODE_ENV === "production";
  response.cookies.set(
    PHOTOGRAPHER_SESSION_COOKIE,
    rawSessionToken,
    getSessionCookieOptions(expiresAt)
  );
  const csrf = createCsrfTokenPair();
  response.cookies.set(CSRF_COOKIE, csrf.cookieValue, {
    httpOnly: false, // readable by same-origin client JS for double-submit header
    secure: isProd,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
  return csrf.token;
}

export function clearSessionCookies(response: NextResponse): void {
  const isProd = getEnv().NODE_ENV === "production";
  response.cookies.set(PHOTOGRAPHER_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  response.cookies.set(CSRF_COOKIE, "", {
    httpOnly: false,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function createPhotographerSession(params: {
  userId: string;
  userAgent?: string | null;
  ip?: string | null;
}) {
  const rawToken = generateSecureToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  const session = await prisma.photographerSession.create({
    data: {
      userId: params.userId,
      tokenHash,
      userAgent: params.userAgent?.slice(0, 255) ?? null,
      ipHash: params.ip ? sha256Hex(params.ip) : null,
      expiresAt,
    },
  });

  return { rawToken, session };
}

export async function createAuthToken(
  userId: string,
  type: "EMAIL_VERIFY" | "PASSWORD_RESET" | "PAYOUT_CHANGE_OTP"
) {
  const rawToken = generateSecureToken(32);
  const tokenHash = sha256Hex(rawToken);
  const ttlHours =
    type === "EMAIL_VERIFY"
      ? EMAIL_VERIFY_TTL_HOURS
      : type === "PASSWORD_RESET"
        ? PASSWORD_RESET_TTL_HOURS
        : 0.25; // 15 minutes for payout OTP
  const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);

  await prisma.authToken.create({
    data: {
      userId,
      type,
      tokenHash,
      expiresAt,
    },
  });

  return { rawToken, expiresAt };
}

export async function resolvePhotographerFromToken(
  rawToken: string | null | undefined
): Promise<AuthenticatedPhotographer | null> {
  if (!rawToken) return null;
  const tokenHash = sha256Hex(rawToken);
  const session = await prisma.photographerSession.findUnique({
    where: { tokenHash },
    include: {
      user: {
        include: { studioProfile: true },
      },
    },
  });

  if (!session || session.revokedAt || session.expiresAt <= new Date()) {
    return null;
  }

  return {
    userId: session.user.id,
    sessionId: session.id,
    email: session.user.email,
    role: session.user.role,
    emailVerifiedAt: session.user.emailVerifiedAt,
    totpEnabled: session.user.totpEnabled,
    studioName: session.user.studioProfile?.displayName ?? null,
    studioSlug: session.user.studioProfile?.slug ?? null,
  };
}

export function extractCookieFromRequest(
  request: Request,
  cookieName: string
): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === cookieName) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export async function getSessionFromRequest(
  request: Request
): Promise<AuthenticatedPhotographer | null> {
  const token = extractCookieFromRequest(request, PHOTOGRAPHER_SESSION_COOKIE);
  return resolvePhotographerFromToken(token);
}

export async function getServerSession(): Promise<AuthenticatedPhotographer | null> {
  const store = await cookies();
  const token = store.get(PHOTOGRAPHER_SESSION_COOKIE)?.value;
  return resolvePhotographerFromToken(token);
}

export async function requirePhotographer(
  request: Request
): Promise<AuthenticatedPhotographer> {
  const session = await getSessionFromRequest(request);
  if (!session) {
    throw new AppError(401, "UNAUTHORIZED", t("common.unauthorized"));
  }
  return session;
}

/**
 * Enforces row-level event ownership on the server.
 * Always returns 404 when the event does not belong to the photographer
 * to avoid leaking the existence of another photographer's event IDs.
 */
export async function requireOwnedEvent(photographerId: string, eventId: string) {
  const event = await prisma.event.findFirst({
    where: { id: eventId, ownerId: photographerId },
  });
  if (!event) {
    throw new AppError(404, "EVENT_NOT_FOUND", t("common.notFound"));
  }
  return event;
}

export async function revokeAllUserSessions(userId: string): Promise<number> {
  const result = await prisma.photographerSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count;
}
