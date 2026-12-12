import type { NextResponse } from "next/server";
import {
  CSRF_COOKIE,
  GUEST_SESSION_COOKIE,
  getAppConfig,
} from "@/config/app";
import { getEnv } from "@/config/env";
import { extractCookieFromRequest } from "./auth";
import { generateSecureToken, sha256Hex } from "./crypto";
import { createCsrfTokenPair } from "./csrf";
import { prisma } from "./db";
import { AppError } from "./errors";

export interface AuthenticatedGuestSession {
  id: string;
  eventId: string;
  status: "ACTIVE" | "PENDING_APPROVAL" | "APPROVED" | "DENIED" | "DELETED" | "EXPIRED";
  expiresAt: Date;
}

export function attachGuestSessionCookies(
  response: NextResponse,
  rawSessionToken: string,
  expiresAt: Date
): string {
  const isProd = getEnv().NODE_ENV === "production";
  response.cookies.set(GUEST_SESSION_COOKIE, rawSessionToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
  const csrf = createCsrfTokenPair();
  response.cookies.set(CSRF_COOKIE, csrf.cookieValue, {
    httpOnly: false,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
  return csrf.token;
}

export function clearGuestSessionCookies(response: NextResponse): void {
  const isProd = getEnv().NODE_ENV === "production";
  response.cookies.set(GUEST_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function createGuestSession(params: {
  eventId: string;
  status?: "ACTIVE" | "PENDING_APPROVAL";
  phoneHash?: string | null;
}) {
  const rawToken = generateSecureToken(32);
  const sessionTokenHash = sha256Hex(rawToken);
  const retentionHours = getAppConfig().retention.selfieHours;
  const expiresAt = new Date(Date.now() + retentionHours * 60 * 60 * 1000);

  const session = await prisma.guestSession.create({
    data: {
      eventId: params.eventId,
      sessionTokenHash,
      status: params.status ?? "ACTIVE",
      phoneHash: params.phoneHash ?? null,
      expiresAt,
    },
  });

  return { rawToken, session };
}

/**
 * Resolves the current GuestSession cookie ONLY if it matches the requested eventId.
 * A guest session from Event A NEVER grants access to Event B.
 */
export async function getGuestSessionForEvent(
  request: Request,
  eventId: string
): Promise<AuthenticatedGuestSession | null> {
  const rawToken = extractCookieFromRequest(request, GUEST_SESSION_COOKIE);
  if (!rawToken) return null;

  const sessionTokenHash = sha256Hex(rawToken);
  const session = await prisma.guestSession.findUnique({
    where: { sessionTokenHash },
    select: {
      id: true,
      eventId: true,
      status: true,
      expiresAt: true,
      deletedAt: true,
    },
  });

  if (!session || session.deletedAt || session.expiresAt <= new Date()) {
    return null;
  }

  // Strict single-event scope enforcement
  if (session.eventId !== eventId) {
    return null;
  }

  return {
    id: session.id,
    eventId: session.eventId,
    status: session.status,
    expiresAt: session.expiresAt,
  };
}

export async function requireAuthorizedGuestSession(
  request: Request,
  eventId: string
): Promise<AuthenticatedGuestSession> {
  const session = await getGuestSessionForEvent(request, eventId);
  if (!session) {
    throw new AppError(
      401,
      "GUEST_SESSION_REQUIRED",
      "Please enter the event gallery first."
    );
  }
  if (session.status === "PENDING_APPROVAL") {
    throw new AppError(
      403,
      "APPROVAL_PENDING",
      "Your request to enter this event is still waiting for approval."
    );
  }
  if (session.status === "DENIED") {
    throw new AppError(
      403,
      "APPROVAL_DENIED",
      "Access to this event was not approved."
    );
  }
  if (session.status !== "ACTIVE" && session.status !== "APPROVED") {
    throw new AppError(401, "GUEST_SESSION_INACTIVE", "Your session has ended.");
  }
  return session;
}

export type EventAvailability =
  | "READY"
  | "NOT_OPEN_YET"
  | "EXPIRED"
  | "CLOSED";

export function evaluateEventAvailability(event: {
  status: string;
  galleryOpensAt: Date;
  galleryExpiresAt: Date;
}): EventAvailability {
  const now = new Date();
  if (event.status === "CLOSED" || event.status === "ARCHIVED") {
    return "CLOSED";
  }
  if (event.status === "DRAFT" || event.galleryOpensAt > now) {
    return "NOT_OPEN_YET";
  }
  if (event.galleryExpiresAt <= now) {
    return "EXPIRED";
  }
  return "READY";
}
