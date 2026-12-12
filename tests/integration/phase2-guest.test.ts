import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as signupPost } from "@/app/api/auth/signup/route";
import { POST as decideApprovalPost } from "@/app/api/events/[eventId]/approvals/[approvalId]/route";
import { POST as createEventPost } from "@/app/api/events/route";
import { POST as guestConsentPost } from "@/app/api/guest/events/[slug]/consent/route";
import { POST as guestEnterPost } from "@/app/api/guest/events/[slug]/enter/route";
import { POST as guestRejectPost } from "@/app/api/guest/events/[slug]/matches/reject/route";
import { GET as guestPhotoImageGet } from "@/app/api/guest/events/[slug]/photos/[photoId]/image/route";
import { POST as guestDeletePost } from "@/app/api/guest/events/[slug]/privacy/delete/route";
import { POST as guestRequestPost } from "@/app/api/guest/events/[slug]/requests/route";
import { GET as guestResultsGet } from "@/app/api/guest/events/[slug]/results/route";
import { GET as guestEventGet } from "@/app/api/guest/events/[slug]/route";
import { POST as guestSearchPost } from "@/app/api/guest/events/[slug]/search/route";
import { CSRF_COOKIE, CSRF_HEADER, GUEST_SESSION_COOKIE } from "@/config/app";
import { generateUnguessableSlug, sha256Hex } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { processUploadedPhoto } from "@/lib/image";
import { resetRateLimit } from "@/lib/rate-limit";
import {
  getFaceProvider,
  getStorageProvider,
  resetProvidersForTesting,
} from "@/providers";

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
  opts?: { cookies?: Record<string, string>; ip?: string }
) {
  const headers = new Headers();
  headers.set("origin", APP_ORIGIN);
  if (opts?.ip) headers.set("x-forwarded-for", opts.ip);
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

async function seedPhotographerAndEvent(opts: {
  email: string;
  title: string;
  accessMode: "PUBLIC" | "PIN" | "APPROVAL";
  status?: "DRAFT" | "LIVE" | "CLOSED";
  expiresOffsetDays?: number;
  allowGallerySelfie?: boolean;
  childrenSearchable?: boolean;
}) {
  const signup = await signupPost(
    req("/api/auth/signup", "POST", {
      email: opts.email,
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
        title: opts.title,
        date: "2026-12-20",
        galleryDurationDays: 90,
        accessMode: opts.accessMode,
        faceSearchEnabled: true,
        faceTermsAccepted: true,
        allowGallerySelfie: opts.allowGallerySelfie ?? false,
        childrenSearchable: opts.childrenSearchable ?? false,
        pricePerPhotoMinor: 50000,
        galleryCapMinor: 300000,
        sponsoredMode: "FREE_HIGHLIGHTS",
      },
      { cookies }
    )
  );
  const created = (await evRes.json()) as {
    event: { id: string; slug: string; pin: string | null };
  };

  const expiresAt = new Date(
    Date.now() + (opts.expiresOffsetDays ?? 90) * 24 * 60 * 60 * 1000
  );

  const faceProvider = getFaceProvider();
  const collectionId = await faceProvider.ensureCollection(created.event.id);

  await prisma.event.update({
    where: { id: created.event.id },
    data: {
      status: opts.status ?? "LIVE",
      galleryExpiresAt: expiresAt,
      faceCollectionId: collectionId,
    },
  });

  // Seed 3 real processed photos (photo 0 is a free highlight)
  const storage = getStorageProvider();
  const photoIds: string[] = [];
  for (let i = 0; i < 3; i++) {
    const raw = await sharp({
      create: {
        width: 120,
        height: 150,
        channels: 3,
        background: { r: 180 + i * 20, g: 140, b: 110 },
      },
    })
      .jpeg({ quality: 85 })
      .toBuffer();
    const processed = await processUploadedPhoto(raw, "Lumen Studio");
    const token = generateUnguessableSlug(21);
    const originalKey = `originals/${created.event.id}/${token}.jpg`;
    const previewKey = `previews/${created.event.id}/${token}.jpg`;
    const thumbKey = `thumbs/${created.event.id}/${token}.jpg`;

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
        isHighlight: i === 0,
        status: "READY",
        checksum: sha256Hex(Buffer.concat([raw, Buffer.from(String(i))])),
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
    photoIds.push(photo.id);
  }

  return {
    userId,
    photographerCookies: cookies,
    eventId: created.event.id,
    slug: created.event.slug,
    pin: created.event.pin,
    photoIds,
  };
}

describe("Phase 2: Guest core (all access modes, consent, search, Not-Me, fallbacks, single-event scoping, deletion)", () => {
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

  it("completes the end-to-end PUBLIC guest flow: consent gate, search, watermarked previews, Not-Me, fallback request, and deletion", async () => {
    const ev = await seedPhotographerAndEvent({
      email: "pub@studio.example",
      title: "Ada & Tunde Wedding",
      accessMode: "PUBLIC",
      allowGallerySelfie: false,
      childrenSearchable: false,
    });

    // 1. Enter PUBLIC event
    const enterRes = await guestEnterPost(
      req(`/api/guest/events/${ev.slug}/enter`, "POST", {}),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(enterRes.status).toBe(201);
    const guestCookies = extractSetCookies(enterRes);
    expect(guestCookies[GUEST_SESSION_COOKIE]).toBeDefined();

    // 2. Attempting selfie search WITHOUT consent MUST be blocked (400 CONSENT_REQUIRED)
    const blockedNoConsent = await guestSearchPost(
      req(
        `/api/guest/events/${ev.slug}/search`,
        "POST",
        { source: "demo" },
        { cookies: guestCookies }
      ),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(blockedNoConsent.status).toBe(400);

    // 3. Record explicit consent
    const consentRes = await guestConsentPost(
      req(
        `/api/guest/events/${ev.slug}/consent`,
        "POST",
        { accepted: true },
        { cookies: guestCookies }
      ),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(consentRes.status).toBe(201);

    // 4. Gallery selfie rejected when allowGallerySelfie=false; child search rejected when childrenSearchable=false
    const galleryBlocked = await guestSearchPost(
      req(
        `/api/guest/events/${ev.slug}/search`,
        "POST",
        { source: "gallery", imageBase64: "AAAA" },
        { cookies: guestCookies }
      ),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(galleryBlocked.status).toBe(403);

    const childBlocked = await guestSearchPost(
      req(
        `/api/guest/events/${ev.slug}/search`,
        "POST",
        { source: "demo", isChildSearch: true, guardianConsentAccepted: true },
        { cookies: guestCookies }
      ),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(childBlocked.status).toBe(403);

    // 5. Run mock selfie search
    const searchRes = await guestSearchPost(
      req(
        `/api/guest/events/${ev.slug}/search`,
        "POST",
        { source: "demo", demoSeed: "wedding-guest" },
        { cookies: guestCookies }
      ),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as { matchCount: number };
    expect(searchJson.matchCount).toBeGreaterThan(0);

    // 6. Fetch results grid
    const resultsRes = await guestResultsGet(
      req(`/api/guest/events/${ev.slug}/results?tab=matches`, "GET", undefined, {
        cookies: guestCookies,
      }),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(resultsRes.status).toBe(200);
    const resultsJson = (await resultsRes.json()) as {
      matchTotal: number;
      highlightTotal: number;
      photos: Array<{ id: string }>;
    };
    expect(resultsJson.matchTotal).toBeGreaterThan(0);
    expect(resultsJson.highlightTotal).toBe(1);

    const matchedPhotoId = resultsJson.photos[0]!.id;

    // 7. Watermarked preview succeeds; original variant is strictly forbidden (403)
    const previewRes = await guestPhotoImageGet(
      req(
        `/api/guest/events/${ev.slug}/photos/${matchedPhotoId}/image?variant=preview`,
        "GET",
        undefined,
        { cookies: guestCookies }
      ),
      { params: Promise.resolve({ slug: ev.slug, photoId: matchedPhotoId }) }
    );
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers.get("content-type")).toBe("image/jpeg");

    const origBlocked = await guestPhotoImageGet(
      req(
        `/api/guest/events/${ev.slug}/photos/${matchedPhotoId}/image?variant=original`,
        "GET",
        undefined,
        { cookies: guestCookies }
      ),
      { params: Promise.resolve({ slug: ev.slug, photoId: matchedPhotoId }) }
    );
    expect(origBlocked.status).toBe(403);

    // 8. "Not me" removes the photo from the guest's results
    const beforeCount = resultsJson.matchTotal;
    const rejectRes = await guestRejectPost(
      req(
        `/api/guest/events/${ev.slug}/matches/reject`,
        "POST",
        { photoIds: [matchedPhotoId], reportWrongMatch: true },
        { cookies: guestCookies }
      ),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(rejectRes.status).toBe(200);

    const afterReject = await guestResultsGet(
      req(`/api/guest/events/${ev.slug}/results?tab=matches`, "GET", undefined, {
        cookies: guestCookies,
      }),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(((await afterReject.json()) as { matchTotal: number }).matchTotal).toBe(
      beforeCount - 1
    );

    // 9. Fallback request (FIND_ME) creates an open ReportedIssue
    const fbRes = await guestRequestPost(
      req(
        `/api/guest/events/${ev.slug}/requests`,
        "POST",
        {
          type: "FIND_ME",
          guestLabel: "0803 ••• 4412",
          message: "I wore a red gele at table 7.",
        },
        { cookies: guestCookies }
      ),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(fbRes.status).toBe(201);

    // 10. Delete my selfie & data now wipes matches & session
    const delRes = await guestDeletePost(
      req(
        `/api/guest/events/${ev.slug}/privacy/delete`,
        "POST",
        {},
        { cookies: guestCookies }
      ),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(delRes.status).toBe(200);

    // Old guest cookie can no longer access results
    const postDeleteResults = await guestResultsGet(
      req(`/api/guest/events/${ev.slug}/results`, "GET", undefined, {
        cookies: guestCookies,
      }),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(postDeleteResults.status).toBe(401);
  });

  it("enforces PIN gate, rate-limit lockout, and single-event session isolation", async () => {
    const pinEvent = await seedPhotographerAndEvent({
      email: "pin@studio.example",
      title: "Private PIN Wedding",
      accessMode: "PIN",
    });
    const otherEvent = await seedPhotographerAndEvent({
      email: "other@studio.example",
      title: "Second Event",
      accessMode: "PUBLIC",
    });

    // Wrong PIN fails 5 times then locks out (429) on 6th attempt from same IP
    for (let i = 0; i < 5; i++) {
      const bad = await guestEnterPost(
        req(
          `/api/guest/events/${pinEvent.slug}/enter`,
          "POST",
          { pin: "0000" },
          { ip: "10.0.0.55" }
        ),
        { params: Promise.resolve({ slug: pinEvent.slug }) }
      );
      expect(bad.status).toBe(401);
    }

    const locked = await guestEnterPost(
      req(
        `/api/guest/events/${pinEvent.slug}/enter`,
        "POST",
        { pin: pinEvent.pin! },
        { ip: "10.0.0.55" }
      ),
      { params: Promise.resolve({ slug: pinEvent.slug }) }
    );
    expect(locked.status).toBe(429);

    // Correct PIN from a fresh IP succeeds
    const okPin = await guestEnterPost(
      req(
        `/api/guest/events/${pinEvent.slug}/enter`,
        "POST",
        { pin: pinEvent.pin! },
        { ip: "10.0.0.99" }
      ),
      { params: Promise.resolve({ slug: pinEvent.slug }) }
    );
    expect(okPin.status).toBe(201);
    const pinCookies = extractSetCookies(okPin);

    // Single-event scope: cookie from pinEvent MUST NOT grant access to otherEvent (401)
    const crossEventResults = await guestResultsGet(
      req(`/api/guest/events/${otherEvent.slug}/results`, "GET", undefined, {
        cookies: pinCookies,
      }),
      { params: Promise.resolve({ slug: otherEvent.slug }) }
    );
    expect(crossEventResults.status).toBe(401);
  });

  it("enforces APPROVAL gate (pending -> approved and pending -> denied) and closed/expired states", async () => {
    const appEvent = await seedPhotographerAndEvent({
      email: "app@studio.example",
      title: "VIP Approval Gala",
      accessMode: "APPROVAL",
    });

    // Guest 1 requests approval -> PENDING_APPROVAL (202), blocked from searching until approved
    const req1 = await guestEnterPost(
      req(`/api/guest/events/${appEvent.slug}/enter`, "POST", {
        guestName: "Ngozi O.",
        guestNote: "Table 3",
      }),
      { params: Promise.resolve({ slug: appEvent.slug }) }
    );
    expect(req1.status).toBe(202);
    const cookies1 = extractSetCookies(req1);
    const approvalId1 = ((await req1.json()) as { approvalRequestId: string })
      .approvalRequestId;

    const blockedWhilePending = await guestConsentPost(
      req(
        `/api/guest/events/${appEvent.slug}/consent`,
        "POST",
        { accepted: true },
        { cookies: cookies1 }
      ),
      { params: Promise.resolve({ slug: appEvent.slug }) }
    );
    expect(blockedWhilePending.status).toBe(403);

    // Photographer approves Guest 1
    const approveRes = await decideApprovalPost(
      req(
        `/api/events/${appEvent.eventId}/approvals/${approvalId1}`,
        "POST",
        { decision: "APPROVED" },
        { cookies: appEvent.photographerCookies }
      ),
      { params: Promise.resolve({ eventId: appEvent.eventId, approvalId: approvalId1 }) }
    );
    expect(approveRes.status).toBe(200);

    // Guest 1 can now record consent and search!
    const consentAfterApprove = await guestConsentPost(
      req(
        `/api/guest/events/${appEvent.slug}/consent`,
        "POST",
        { accepted: true },
        { cookies: cookies1 }
      ),
      { params: Promise.resolve({ slug: appEvent.slug }) }
    );
    expect(consentAfterApprove.status).toBe(201);

    // Guest 2 requests approval and gets DENIED
    const req2 = await guestEnterPost(
      req(`/api/guest/events/${appEvent.slug}/enter`, "POST", {
        guestName: "Unknown Person",
      }),
      { params: Promise.resolve({ slug: appEvent.slug }) }
    );
    const cookies2 = extractSetCookies(req2);
    const approvalId2 = ((await req2.json()) as { approvalRequestId: string })
      .approvalRequestId;

    await decideApprovalPost(
      req(
        `/api/events/${appEvent.eventId}/approvals/${approvalId2}`,
        "POST",
        { decision: "DENIED" },
        { cookies: appEvent.photographerCookies }
      ),
      { params: Promise.resolve({ eventId: appEvent.eventId, approvalId: approvalId2 }) }
    );

    const deniedRes = await guestConsentPost(
      req(
        `/api/guest/events/${appEvent.slug}/consent`,
        "POST",
        { accepted: true },
        { cookies: cookies2 }
      ),
      { params: Promise.resolve({ slug: appEvent.slug }) }
    );
    expect(deniedRes.status).toBe(403);

    // Closed & expired event states return accurate availability & block entry
    const expiredEv = await seedPhotographerAndEvent({
      email: "exp@studio.example",
      title: "Expired Gala",
      accessMode: "PUBLIC",
      expiresOffsetDays: -2,
    });
    const expInfo = await guestEventGet(
      req(`/api/guest/events/${expiredEv.slug}`, "GET"),
      { params: Promise.resolve({ slug: expiredEv.slug }) }
    );
    expect(expInfo.status).toBe(200);
    expect(((await expInfo.json()) as { event: { availability: string } }).event.availability).toBe(
      "EXPIRED"
    );

    const enterExpired = await guestEnterPost(
      req(`/api/guest/events/${expiredEv.slug}/enter`, "POST", {}),
      { params: Promise.resolve({ slug: expiredEv.slug }) }
    );
    expect(enterExpired.status).toBe(403);
  });
});
