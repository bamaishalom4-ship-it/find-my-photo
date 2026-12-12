import { NextRequest } from "next/server";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GET as adminAuditGet } from "@/app/api/admin/audit/route";
import {
  GET as adminIssuesGet,
  PATCH as adminIssuesPatch,
} from "@/app/api/admin/issues/route";
import { POST as signupPost } from "@/app/api/auth/signup/route";
import { POST as cronRetentionPost } from "@/app/api/cron/retention/route";
import { POST as purgeFacesPost } from "@/app/api/events/[eventId]/purge-faces/route";
import { POST as createEventPost } from "@/app/api/events/route";
import { POST as consentPost } from "@/app/api/guest/events/[slug]/consent/route";
import { POST as enterPost } from "@/app/api/guest/events/[slug]/enter/route";
import { POST as optOutPost } from "@/app/api/guest/events/[slug]/opt-out/route";
import { POST as guestRequestPost } from "@/app/api/guest/events/[slug]/requests/route";
import { POST as searchPost } from "@/app/api/guest/events/[slug]/search/route";
import { CSRF_COOKIE, CSRF_HEADER } from "@/config/app";
import { getEnv } from "@/config/env";
import {
  generateSecureToken,
  generateUnguessableSlug,
  sha256Hex,
} from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { processUploadedPhoto } from "@/lib/image";
import { resetRateLimit } from "@/lib/rate-limit";
import {
  getFaceProvider,
  getJobQueue,
  getStorageProvider,
  resetProvidersForTesting,
} from "@/providers";
import type { MockFaceProvider } from "@/providers/face/mock";
import { proxy } from "@/proxy";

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

function req(
  path: string,
  method: string,
  body?: unknown,
  opts?: { cookies?: Record<string, string>; headers?: Record<string, string> }
) {
  const headers = new Headers(opts?.headers);
  headers.set("origin", APP_ORIGIN);
  if (opts?.cookies) {
    headers.set("cookie", buildCookieHeader(opts.cookies));
    const csrf = opts.cookies[CSRF_COOKIE];
    if (csrf) headers.set(CSRF_HEADER, csrf);
  }
  if (body !== undefined) {
    headers.set("content-type", "application/json");
  }
  return new Request(`${APP_ORIGIN}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function seedStudioAndEvent(email: string, title: string, dateIso = "2026-12-20") {
  const signup = await signupPost(
    req("/api/auth/signup", "POST", {
      email,
      password: "PhotographerPass123!",
      studioName: "Lumen Studio",
    })
  );
  const cookies = extractSetCookies(signup);
  const userId = ((await signup.json()) as { user: { id: string } }).user.id;

  const evRes = await createEventPost(
    req(
      "/api/events",
      "POST",
      {
        title,
        date: dateIso,
        galleryDurationDays: 90,
        accessMode: "PUBLIC",
        faceSearchEnabled: true,
        faceTermsAccepted: true,
        pricePerPhotoMinor: 50000,
        galleryCapMinor: 300000,
        sponsoredMode: "NONE",
      },
      { cookies }
    )
  );
  const created = (await evRes.json()) as { event: { id: string; slug: string } };
  const faceProvider = getFaceProvider() as MockFaceProvider;
  const collectionId = await faceProvider.ensureCollection(created.event.id);

  await prisma.event.update({
    where: { id: created.event.id },
    data: {
      status: "LIVE",
      date: new Date(dateIso),
      faceCollectionId: collectionId,
    },
  });

  const raw = await sharp({
    create: {
      width: 100,
      height: 120,
      channels: 3,
      background: { r: 200, g: 150, b: 120 },
    },
  })
    .jpeg({ quality: 85 })
    .toBuffer();
  const processed = await processUploadedPhoto(raw, "Lumen Studio");
  const token = generateUnguessableSlug(21);
  const originalKey = `originals/${created.event.id}/${token}.jpg`;
  const previewKey = `previews/${created.event.id}/${token}.jpg`;
  const thumbKey = `thumbs/${created.event.id}/${token}.jpg`;

  const storage = getStorageProvider();
  await storage.putObject({ key: originalKey, body: processed.originalBuffer, contentType: "image/jpeg" });
  await storage.putObject({ key: previewKey, body: processed.previewBuffer, contentType: "image/jpeg" });
  await storage.putObject({ key: thumbKey, body: processed.thumbBuffer, contentType: "image/jpeg" });

  const photo = await prisma.photo.create({
    data: {
      eventId: created.event.id,
      originalKey,
      previewKey,
      thumbKey,
      width: processed.width,
      height: processed.height,
      status: "READY",
      checksum: sha256Hex(Buffer.concat([raw, Buffer.from(email)])),
    },
  });

  const faces = await faceProvider.indexPhotoFaces({
    collectionId,
    photoId: photo.id,
    imageBuffer: processed.previewBuffer,
  });

  await prisma.faceRecord.createMany({
    data: faces.map((f) => ({
      photoId: photo.id,
      eventId: created.event.id,
      providerFaceId: f.providerFaceId,
      boundingBox: f.boundingBox,
    })),
  });

  await prisma.photo.update({
    where: { id: photo.id },
    data: { faceCount: faces.length, facesIndexed: true },
  });

  return {
    userId,
    cookies,
    eventId: created.event.id,
    slug: created.event.slug,
    collectionId,
    photoId: photo.id,
  };
}

describe("Phase 4: Privacy, opt-out registry, purge job, retention scheduler, admin RBAC, and security headers", () => {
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

  it("hides opted-out people from other guests' search results and requires explicit opt-out consent", async () => {
    const ev = await seedStudioAndEvent("optout@studio.example", "Opt-Out Gala");

    // Must reject opt-out without consentAccepted: true
    const noConsent = await optOutPost(
      req(`/api/guest/events/${ev.slug}/opt-out`, "POST", {
        consentAccepted: false,
        source: "demo",
      }),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(noConsent.status).toBe(400);

    // Opt out with consent (suppressing the person's face IDs for this event)
    const okOptOut = await optOutPost(
      req(`/api/guest/events/${ev.slug}/opt-out`, "POST", {
        consentAccepted: true,
        source: "demo",
        demoSeed: "opted-out-person",
      }),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(okOptOut.status).toBe(201);
    const optOutCount = await prisma.optOut.count({ where: { eventId: ev.eventId } });
    expect(optOutCount).toBeGreaterThan(0);

    // Another guest enters, consents, and searches with that opted-out person's face -> MUST return 0 matches!
    const enterB = await enterPost(
      req(`/api/guest/events/${ev.slug}/enter`, "POST", {}),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    const cookiesB = extractSetCookies(enterB);
    await consentPost(
      req(`/api/guest/events/${ev.slug}/consent`, "POST", { accepted: true }, {
        cookies: cookiesB,
      }),
      { params: Promise.resolve({ slug: ev.slug }) }
    );

    const searchB = await searchPost(
      req(
        `/api/guest/events/${ev.slug}/search`,
        "POST",
        { source: "demo", demoSeed: "opted-out-person" },
        { cookies: cookiesB }
      ),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(searchB.status).toBe(200);
    expect(((await searchB.json()) as { matchCount: number }).matchCount).toBe(0);
  });

  it("requires PURGE confirmation, purges all face data via background job, and preserves paid entitlements", async () => {
    const ev = await seedStudioAndEvent("purge@studio.example", "Purge Wedding");
    const faceProvider = getFaceProvider() as MockFaceProvider;

    // Create a guest session + paid entitlement that MUST survive face purge
    const guest = await prisma.guestSession.create({
      data: {
        eventId: ev.eventId,
        sessionTokenHash: sha256Hex(generateSecureToken(32)),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    await prisma.entitlement.create({
      data: {
        eventId: ev.eventId,
        guestSessionId: guest.id,
        photoId: ev.photoId,
        source: "PURCHASE",
      },
    });

    // Wrong confirmation text -> 400
    const badConfirm = await purgeFacesPost(
      req(
        `/api/events/${ev.eventId}/purge-faces`,
        "POST",
        { confirmText: "delete" },
        { cookies: ev.cookies }
      ),
      { params: Promise.resolve({ eventId: ev.eventId }) }
    );
    expect(badConfirm.status).toBe(400);

    // Exact "PURGE" -> queues background job
    const okPurge = await purgeFacesPost(
      req(
        `/api/events/${ev.eventId}/purge-faces`,
        "POST",
        { confirmText: "PURGE" },
        { cookies: ev.cookies }
      ),
      { params: Promise.resolve({ eventId: ev.eventId }) }
    );
    expect(okPurge.status).toBe(202);

    await getJobQueue().drain();

    // Verify face collection, FaceRecords, MatchResults, and OptOuts are ALL gone
    expect(faceProvider.getCollectionSize(ev.collectionId)).toBe(0);
    expect(await prisma.faceRecord.count({ where: { eventId: ev.eventId } })).toBe(0);
    expect(await prisma.optOut.count({ where: { eventId: ev.eventId } })).toBe(0);

    const updatedEvent = await prisma.event.findUnique({ where: { id: ev.eventId } });
    expect(updatedEvent?.faceSearchEnabled).toBe(false);
    expect(updatedEvent?.faceCollectionId).toBeNull();
    expect(updatedEvent?.faceDataPurgedAt).not.toBeNull();
    expect(updatedEvent?.status).toBe("CLOSED");

    // Paid entitlements MUST remain intact
    expect(
      await prisma.entitlement.count({ where: { eventId: ev.eventId, revokedAt: null } })
    ).toBe(1);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "EVENT_FACES_PURGED", entityId: ev.eventId },
    });
    expect(audit).not.toBeNull();
  });

  it("runs retention auto-deletion scheduler via CRON_SECRET and blocks unauthorized callers", async () => {
    // Event older than 30 days with face data + expired guest session + expired OTP
    const oldDateIso = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
    const ev = await seedStudioAndEvent("ret@studio.example", "Old Event", oldDateIso);

    const expiredGuest = await prisma.guestSession.create({
      data: {
        eventId: ev.eventId,
        sessionTokenHash: sha256Hex(generateSecureToken(32)),
        phoneHash: sha256Hex("+2348031234412"),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    await prisma.matchResult.create({
      data: {
        guestSessionId: expiredGuest.id,
        photoId: ev.photoId,
        similarity: 94.0,
      },
    });
    await prisma.recoveryOtp.create({
      data: {
        eventId: ev.eventId,
        phoneHash: sha256Hex("+2348031234412"),
        codeHash: "expired",
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    // Unauthenticated -> 401; normal photographer -> 401
    expect((await cronRetentionPost(req("/api/cron/retention", "POST"))).status).toBe(401);
    expect(
      (await cronRetentionPost(req("/api/cron/retention", "POST", undefined, { cookies: ev.cookies })))
        .status
    ).toBe(401);

    // Valid Bearer CRON_SECRET executes sweep
    const cronRes = await cronRetentionPost(
      req("/api/cron/retention", "POST", undefined, {
        headers: { authorization: `Bearer ${getEnv().CRON_SECRET}` },
      })
    );
    expect(cronRes.status).toBe(200);
    const json = (await cronRes.json()) as {
      retention: {
        expiredSessionCount: number;
        purgedEventsCount: number;
        deletedOtps: number;
      };
    };
    expect(json.retention.expiredSessionCount).toBe(1);
    expect(json.retention.purgedEventsCount).toBe(1);
    expect(json.retention.deletedOtps).toBe(1);

    // Verify hard deletions in PostgreSQL
    expect(await prisma.faceRecord.count({ where: { eventId: ev.eventId } })).toBe(0);
    expect(await prisma.matchResult.count({ where: { guestSessionId: expiredGuest.id } })).toBe(0);
    expect(await prisma.recoveryOtp.count({ where: { eventId: ev.eventId } })).toBe(0);
    const cleanedSession = await prisma.guestSession.findUnique({
      where: { id: expiredGuest.id },
    });
    expect(cleanedSession?.phoneHash).toBeNull();
    expect(cleanedSession?.status).toBe("EXPIRED");
  });

  it("restricts admin moderation & audit log to ADMIN role, highlights overdue (>48h) privacy issues, hides flagged photos, and verifies security headers", async () => {
    const ev = await seedStudioAndEvent("owner@studio.example", "Moderation Gala");

    // Guest reports a privacy concern
    const reportRes = await guestRequestPost(
      req(`/api/guest/events/${ev.slug}/requests`, "POST", {
        type: "PRIVACY",
        photoId: ev.photoId,
        message: "Please hide this photo, it shows my child.",
      }),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(reportRes.status).toBe(201);
    const issueId = ((await reportRes.json()) as { issueId: string }).issueId;

    // Backdate issue by 72h to verify >48h overdue privacy flagging
    await prisma.reportedIssue.update({
      where: { id: issueId },
      data: { createdAt: new Date(Date.now() - 72 * 60 * 60 * 1000) },
    });

    // Normal photographer MUST get 403 on admin routes
    const nonAdminIssues = await adminIssuesGet(
      req("/api/admin/issues", "GET", undefined, { cookies: ev.cookies })
    );
    const nonAdminAudit = await adminAuditGet(
      req("/api/admin/audit", "GET", undefined, { cookies: ev.cookies })
    );
    expect(nonAdminIssues.status).toBe(403);
    expect(nonAdminAudit.status).toBe(403);

    // Elevate an admin user
    const adminSignup = await signupPost(
      req("/api/auth/signup", "POST", {
        email: "compliance@findmyphotos.example",
        password: "AdminCompliancePass123!",
        studioName: "Admin",
      })
    );
    const adminCookies = extractSetCookies(adminSignup);
    const adminId = ((await adminSignup.json()) as { user: { id: string } }).user.id;
    await prisma.user.update({ where: { id: adminId }, data: { role: "ADMIN" } });

    const issuesRes = await adminIssuesGet(
      req("/api/admin/issues", "GET", undefined, { cookies: adminCookies })
    );
    expect(issuesRes.status).toBe(200);
    const issuesJson = (await issuesRes.json()) as {
      issues: Array<{ id: string; isOverduePrivacy: boolean }>;
    };
    const flagged = issuesJson.issues.find((i) => i.id === issueId);
    expect(flagged?.isOverduePrivacy).toBe(true);

    // Admin hides the photo immediately
    const hideRes = await adminIssuesPatch(
      req(
        "/api/admin/issues",
        "PATCH",
        { issueId, action: "HIDE_PHOTO" },
        { cookies: adminCookies }
      )
    );
    expect(hideRes.status).toBe(200);
    const photoAfter = await prisma.photo.findUnique({ where: { id: ev.photoId } });
    expect(photoAfter?.isHidden).toBe(true);

    // Verify audit log accessible to admin and contains no raw email addresses
    const auditRes = await adminAuditGet(
      req("/api/admin/audit", "GET", undefined, { cookies: adminCookies })
    );
    expect(auditRes.status).toBe(200);
    const auditText = await auditRes.text();
    expect(auditText).toContain("ADMIN_ISSUE_HIDE_PHOTO");
    expect(auditText).not.toContain("owner@studio.example");

    // Verify mandatory security headers from proxy.ts
    const proxyRes = proxy(new NextRequest("http://localhost:3000/"));
    expect(proxyRes.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(proxyRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(proxyRes.headers.get("x-frame-options")).toBe("DENY");
    expect(proxyRes.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(proxyRes.headers.get("permissions-policy")).toContain("camera=(self)");
  });
});
