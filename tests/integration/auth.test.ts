import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as logoutAllPost } from "@/app/api/auth/logout-all/route";
import { GET as meGet } from "@/app/api/auth/me/route";
import { POST as signupPost } from "@/app/api/auth/signup/route";
import { POST as totpSetupPost } from "@/app/api/auth/totp/setup/route";
import { POST as totpVerifyPost } from "@/app/api/auth/totp/verify/route";
import { POST as verifyEmailPost } from "@/app/api/auth/verify-email/route";
import { GET as getEventById } from "@/app/api/events/[eventId]/route";
import { GET as healthGet } from "@/app/api/health/route";
import { CSRF_COOKIE, CSRF_HEADER, PHOTOGRAPHER_SESSION_COOKIE } from "@/config/app";
import { generateTotpCode, generateUnguessableSlug } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { resetRateLimit } from "@/lib/rate-limit";
import { getMessageProvider, resetProvidersForTesting } from "@/providers";
import type { ConsoleMockMessageProvider } from "@/providers/message/mock";

const APP_ORIGIN = "http://localhost:3000";

function extractSetCookies(res: Response): Record<string, string> {
  const map: Record<string, string> = {};
  const headers = res.headers.getSetCookie?.() ?? [];
  for (const h of headers) {
    const first = h.split(";")[0] ?? "";
    const idx = first.indexOf("=");
    if (idx > 0) {
      map[first.slice(0, idx).trim()] = first.slice(idx + 1).trim();
    }
  }
  return map;
}

function buildCookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function jsonRequest(
  path: string,
  method: string,
  body?: unknown,
  opts?: { origin?: string; cookies?: Record<string, string>; csrfHeader?: string }
) {
  const headers = new Headers();
  headers.set("origin", opts?.origin ?? APP_ORIGIN);
  if (body !== undefined) {
    headers.set("content-type", "application/json");
  }
  if (opts?.cookies) {
    headers.set("cookie", buildCookieHeader(opts.cookies));
  }
  if (opts?.csrfHeader) {
    headers.set(CSRF_HEADER, opts.csrfHeader);
  }
  return new Request(`${APP_ORIGIN}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe("photographer auth, CSRF, 2FA, and access control (integration)", () => {
  beforeEach(async () => {
    resetRateLimit();
    resetProvidersForTesting();
    await prisma.auditLog.deleteMany();
    await prisma.event.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("reports healthy DB and mock providers via /api/health", async () => {
    const res = await healthGet();
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      status: string;
      database: string;
      providers: { face: string; payment: string };
    };
    expect(json.status).toBe("ok");
    expect(json.database).toBe("ok");
    expect(json.providers.face).toBe("mock");
    expect(json.providers.payment).toBe("mock");
  });

  it("rejects cross-origin state-changing requests via CSRF check", async () => {
    const res = await signupPost(
      jsonRequest(
        "/api/auth/signup",
        "POST",
        {
          email: "csrf@example.com",
          password: "LongSecurePassword123!",
          studioName: "CSRF Studio",
        },
        { origin: "https://attacker.example" }
      )
    );
    expect(res.status).toBe(403);
  });

  it("completes signup, email verification, TOTP 2FA, and logout-all-devices", async () => {
    const signupRes = await signupPost(
      jsonRequest("/api/auth/signup", "POST", {
        email: "ada@studio.example",
        password: "LongSecurePassword123!",
        studioName: "Ada Portraits",
      })
    );
    expect(signupRes.status).toBe(201);

    const rawSetCookies = signupRes.headers.getSetCookie?.() ?? [];
    const sessionHeader = rawSetCookies.find((c) =>
      c.startsWith(`${PHOTOGRAPHER_SESSION_COOKIE}=`)
    );
    expect(sessionHeader).toBeDefined();
    expect(sessionHeader!.toLowerCase()).toContain("httponly");
    expect(sessionHeader!.toLowerCase()).toContain("samesite=lax");

    const cookies = extractSetCookies(signupRes);
    const csrf = cookies[CSRF_COOKIE]!;

    // Extract email verification token from mock message outbox
    const msgProvider = getMessageProvider() as ConsoleMockMessageProvider;
    const verifyMsg = msgProvider
      .getOutbox()
      .find((m) => m.purpose === "EMAIL_VERIFY");
    expect(verifyMsg).toBeDefined();
    const tokenMatch = verifyMsg!.body.match(/token=([a-f0-9]+)/i);
    expect(tokenMatch?.[1]).toBeDefined();

    const verifyRes = await verifyEmailPost(
      jsonRequest(
        "/api/auth/verify-email",
        "POST",
        { token: tokenMatch![1] },
        { cookies, csrfHeader: csrf }
      )
    );
    expect(verifyRes.status).toBe(200);

    // Setup and enable TOTP 2FA
    const setupRes = await totpSetupPost(
      jsonRequest("/api/auth/totp/setup", "POST", {}, { cookies, csrfHeader: csrf })
    );
    expect(setupRes.status).toBe(200);
    const setupBody = (await setupRes.json()) as { secret: string; otpauthUri: string };
    expect(setupBody.otpauthUri).toContain("otpauth://totp/");

    const totpCode = generateTotpCode(setupBody.secret);
    const enableRes = await totpVerifyPost(
      jsonRequest(
        "/api/auth/totp/verify",
        "POST",
        { code: totpCode },
        { cookies, csrfHeader: csrf }
      )
    );
    expect(enableRes.status).toBe(200);

    // Login without TOTP code must be rejected with 403 TOTP_REQUIRED
    const loginMissingTotp = await loginPost(
      jsonRequest("/api/auth/login", "POST", {
        email: "ada@studio.example",
        password: "LongSecurePassword123!",
      })
    );
    expect(loginMissingTotp.status).toBe(403);

    // Login with valid TOTP code succeeds and creates a second session
    const loginOk = await loginPost(
      jsonRequest("/api/auth/login", "POST", {
        email: "ada@studio.example",
        password: "LongSecurePassword123!",
        totpCode: generateTotpCode(setupBody.secret),
      })
    );
    expect(loginOk.status).toBe(200);
    const secondCookies = extractSetCookies(loginOk);

    // Logout all devices invalidates BOTH sessions
    const logoutAllRes = await logoutAllPost(
      jsonRequest(
        "/api/auth/logout-all",
        "POST",
        {},
        { cookies: secondCookies, csrfHeader: secondCookies[CSRF_COOKIE]! }
      )
    );
    expect(logoutAllRes.status).toBe(200);

    const meFirst = await meGet(
      jsonRequest("/api/auth/me", "GET", undefined, { cookies })
    );
    const meSecond = await meGet(
      jsonRequest("/api/auth/me", "GET", undefined, { cookies: secondCookies })
    );
    expect(meFirst.status).toBe(401);
    expect(meSecond.status).toBe(401);
  });

  it("enforces strict per-photographer event ownership (returns 404 to another user, 401 to unauthenticated)", async () => {
    const resA = await signupPost(
      jsonRequest("/api/auth/signup", "POST", {
        email: "owner-a@studio.example",
        password: "OwnerAPassword123!",
        studioName: "Studio A",
      })
    );
    const cookiesA = extractSetCookies(resA);
    const userA = ((await resA.json()) as { user: { id: string } }).user;

    const resB = await signupPost(
      jsonRequest("/api/auth/signup", "POST", {
        email: "other-b@studio.example",
        password: "OtherBPassword123!",
        studioName: "Studio B",
      })
    );
    const cookiesB = extractSetCookies(resB);

    const eventA = await prisma.event.create({
      data: {
        ownerId: userA.id,
        title: "Private Wedding A",
        date: new Date("2026-12-20T10:00:00Z"),
        slug: generateUnguessableSlug(21),
        galleryExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });

    // Unauthenticated -> 401
    const unauthRes = await getEventById(
      jsonRequest(`/api/events/${eventA.id}`, "GET"),
      { params: Promise.resolve({ eventId: eventA.id }) }
    );
    expect(unauthRes.status).toBe(401);

    // Photographer B -> 404 (cannot access or enumerate Photographer A's event)
    const crossRes = await getEventById(
      jsonRequest(`/api/events/${eventA.id}`, "GET", undefined, { cookies: cookiesB }),
      { params: Promise.resolve({ eventId: eventA.id }) }
    );
    expect(crossRes.status).toBe(404);

    // Owner A -> 200
    const ownerRes = await getEventById(
      jsonRequest(`/api/events/${eventA.id}`, "GET", undefined, { cookies: cookiesA }),
      { params: Promise.resolve({ eventId: eventA.id }) }
    );
    expect(ownerRes.status).toBe(200);
  });
});
