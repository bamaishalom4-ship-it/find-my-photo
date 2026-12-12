import crypto from "node:crypto";
import type { RekognitionClient } from "@aws-sdk/client-rekognition";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as signupPost } from "@/app/api/auth/signup/route";
import { GET as photographerPhotoImageGet } from "@/app/api/events/[eventId]/photos/[photoId]/image/route";
import { GET as photographerPhotosGet } from "@/app/api/events/[eventId]/photos/route";
import { POST as createEventPost } from "@/app/api/events/route";
import { GET as guestPhotoImageGet } from "@/app/api/guest/events/[slug]/photos/[photoId]/image/route";
import { GET as guestResultsGet } from "@/app/api/guest/events/[slug]/results/route";
import { POST as guestSearchPost } from "@/app/api/guest/events/[slug]/search/route";
import { CSRF_COOKIE, CSRF_HEADER, GUEST_SESSION_COOKIE } from "@/config/app";
import { resetEnvCache } from "@/config/env";
import { generateSecureToken, sha256Hex } from "@/lib/crypto";
import { createCsrfTokenPair } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { processUploadedPhoto } from "@/lib/image";
import { resetRateLimit } from "@/lib/rate-limit";
import {
  getFaceProvider,
  getStorageProvider,
  resetProvidersForTesting,
} from "@/providers";
import { AwsRekognitionProvider } from "@/providers/face/aws-rekognition";
import type { MockFaceProvider } from "@/providers/face/mock";
import { PaystackProvider } from "@/providers/payment/paystack";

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

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx] ?? 0;
}

describe("Phase 6 — Large-event load (3,000 photos, 300 guests), provider resilience & low-bandwidth", () => {
  const createdUserIds: string[] = [];

  beforeEach(() => {
    resetRateLimit();
    resetProvidersForTesting();
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it("handles a 3,000-photo event with 300 guest searches, paginated grids, and ETag/304 caching", async () => {
    const signup = await signupPost(
      req("/api/auth/signup", "POST", {
        email: `p6-load-${generateSecureToken(4)}@example.com`,
        password: "PhotographerPass123!",
        studioName: "Scale Studio",
      })
    );
    expect(signup.status).toBe(201);
    const studioCookies = extractSetCookies(signup);
    const { user } = (await signup.json()) as { user: { id: string } };
    createdUserIds.push(user.id);

    await prisma.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: new Date() },
    });

    const evRes = await createEventPost(
      req(
        "/api/events",
        "POST",
        {
          title: "Grand Convocation 3000",
          date: "2026-12-22",
          galleryDurationDays: 90,
          accessMode: "PUBLIC",
          faceSearchEnabled: true,
          faceTermsAccepted: true,
          pricePerPhotoMinor: 50000,
          galleryCapMinor: 300000,
          sponsoredMode: "FREE_HIGHLIGHTS",
        },
        { cookies: studioCookies }
      )
    );
    expect(evRes.status).toBe(201);
    const { event } = (await evRes.json()) as { event: { id: string; slug: string } };

    const faceProvider = getFaceProvider() as MockFaceProvider;
    const collectionId = await faceProvider.ensureCollection(event.id);
    await prisma.event.update({
      where: { id: event.id },
      data: { status: "LIVE", faceCollectionId: collectionId },
    });

    // 1. Seed 3,000 READY photos + 3,000 FaceRecords in bulk
    const TOTAL_PHOTOS = 3000;
    const photoRows = [];
    const faceRows = [];
    const photoIds: string[] = [];

    for (let i = 0; i < TOTAL_PHOTOS; i++) {
      const photoId = crypto.randomUUID();
      photoIds.push(photoId);
      const bucket = i % 30; // 30 distinct guest clusters -> ~100 photos per cluster
      photoRows.push({
        id: photoId,
        eventId: event.id,
        originalKey: `events/${event.id}/originals/${photoId}.jpg`,
        previewKey: `events/${event.id}/previews/${photoId}.jpg`,
        thumbKey: `events/${event.id}/thumbs/${photoId}.jpg`,
        originalFilename: `IMG_${String(i + 1).padStart(4, "0")}.jpg`,
        width: 1600,
        height: 1200,
        byteSize: 420_000,
        faceCount: 1,
        facesIndexed: true,
        isHighlight: i < 20,
        isHidden: false,
        status: "READY" as const,
        checksum: `chk-${event.id.slice(0, 6)}-${i}`,
      });
      faceRows.push({
        photoId,
        eventId: event.id,
        providerFaceId: `mock_face_${bucket}_${i}`,
        boundingBox: { left: 0.25, top: 0.2, width: 0.3, height: 0.35 },
        isChildSuspected: false,
      });
    }

    await prisma.photo.createMany({ data: photoRows });
    await prisma.faceRecord.createMany({ data: faceRows });

    // Index 1 representative photo per bucket into MockFaceProvider so search matches cleanly
    // while keeping DB at 3,000 real photos & 3,000 real FaceRecords.
    for (let b = 0; b < 30; b++) {
      const seedBuf = Buffer.from(`demo-selfie-guest-${b}`, "utf8");
      // Index 5 photos per bucket into mock provider -> each guest gets 5 matches rapidly
      for (let k = 0; k < 5; k++) {
        const idx = b + k * 30;
        await faceProvider.indexPhotoFaces({
          collectionId,
          photoId: photoIds[idx]!,
          imageBuffer: seedBuf,
        });
      }
    }

    // Store real watermarked JPEG for photo[0] to test ETag / 304 low-bandwidth caching
    const sampleRaw = await sharp({
      create: {
        width: 600,
        height: 450,
        channels: 3,
        background: { r: 220, g: 200, b: 170 },
      },
    })
      .jpeg({ quality: 80 })
      .toBuffer();
    const processed = await processUploadedPhoto(sampleRaw, "Scale Studio");
    const storage = getStorageProvider();
    await storage.putObject({
      key: photoRows[0]!.thumbKey,
      body: processed.thumbBuffer,
      contentType: "image/jpeg",
    });
    await storage.putObject({
      key: photoRows[0]!.previewKey,
      body: processed.previewBuffer,
      contentType: "image/jpeg",
    });

    // 2. Bulk-create 300 guest sessions + consents
    const TOTAL_GUESTS = 300;
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const guestTokens: Array<{
      id: string;
      token: string;
      bucket: number;
      ip: string;
    }> = [];

    const guestRows = [];
    const consentRows = [];
    for (let g = 0; g < TOTAL_GUESTS; g++) {
      const id = crypto.randomUUID();
      const token = generateSecureToken(16);
      guestTokens.push({
        id,
        token,
        bucket: g % 30,
        ip: `198.51.${Math.floor(g / 250) + 1}.${(g % 250) + 1}`,
      });
      guestRows.push({
        id,
        eventId: event.id,
        sessionTokenHash: sha256Hex(token),
        status: "ACTIVE" as const,
        expiresAt,
      });
      consentRows.push({
        eventId: event.id,
        guestSessionId: id,
        policyVersion: "v1.2",
        purpose: "Find my photos from this event only",
      });
    }
    await prisma.guestSession.createMany({ data: guestRows });
    await prisma.consentRecord.createMany({ data: consentRows });

    // 3. Execute 300 guest selfie searches in waves of 20 concurrent guests
    const latenciesMs: number[] = [];
    const csrfToken = createCsrfTokenPair().token;
    const waveSize = 20;
    const startAll = performance.now();

    for (let offset = 0; offset < TOTAL_GUESTS; offset += waveSize) {
      const wave = guestTokens.slice(offset, offset + waveSize);
      const responses = await Promise.all(
        wave.map(async (g) => {
          const t0 = performance.now();
          const res = await guestSearchPost(
            req(
              `/api/guest/events/${event.slug}/search`,
              "POST",
              { source: "demo", demoSeed: `guest-${g.bucket}` },
              {
                cookies: {
                  [GUEST_SESSION_COOKIE]: g.token,
                  [CSRF_COOKIE]: csrfToken,
                },
                headers: { "x-forwarded-for": g.ip },
              }
            ),
            { params: Promise.resolve({ slug: event.slug }) }
          );
          const dt = performance.now() - t0;
          return { status: res.status, body: (await res.json()) as { matchCount?: number }, dt };
        })
      );

      for (const r of responses) {
        expect(r.status).toBe(200);
        expect(r.body.matchCount).toBeGreaterThanOrEqual(5);
        latenciesMs.push(r.dt);
      }
    }

    const totalWallMs = performance.now() - startAll;
    latenciesMs.sort((a, b) => a - b);
    const p50 = Math.round(percentile(latenciesMs, 50));
    const p95 = Math.round(percentile(latenciesMs, 95));

    // Verify all 300 searches succeeded rapidly with sane latency
    expect(latenciesMs.length).toBe(300);
    expect(p95).toBeLessThan(3000);
    console.info(
      `[Phase 6 Load Benchmark] 3,000 photos | 300 guest searches: total=${Math.round(totalWallMs)}ms, p50=${p50}ms, p95=${p95}ms`
    );

    // 4. Verify pagination on photographer's 3,000-photo gallery (last page = 63)
    const lastPageRes = await photographerPhotosGet(
      req(`/api/events/${event.id}/photos?page=63&limit=48`, "GET", undefined, {
        cookies: studioCookies,
      }),
      { params: Promise.resolve({ eventId: event.id }) }
    );
    expect(lastPageRes.status).toBe(200);
    const lastPageBody = (await lastPageRes.json()) as {
      total: number;
      totalPages: number;
      photos: unknown[];
    };
    expect(lastPageBody.total).toBe(3000);
    expect(lastPageBody.totalPages).toBe(63);
    expect(lastPageBody.photos.length).toBe(24); // 3000 - 62*48 = 24

    // 5. Verify guest paginated results + ETag / 304 low-bandwidth thumbnail caching
    const guest0 = guestTokens[0]!;
    const guestResultsRes = await guestResultsGet(
      req(`/api/guest/events/${event.slug}/results?tab=matches&page=1&limit=24`, "GET", undefined, {
        cookies: { [GUEST_SESSION_COOKIE]: guest0.token },
      }),
      { params: Promise.resolve({ slug: event.slug }) }
    );
    expect(guestResultsRes.status).toBe(200);
    const resultsBody = (await guestResultsRes.json()) as {
      matchTotal: number;
      highlightTotal: number;
      totalPages: number;
      photos: Array<{ id: string }>;
    };
    expect(resultsBody.matchTotal).toBeGreaterThanOrEqual(5);
    expect(resultsBody.photos.length).toBeLessThanOrEqual(24);
    expect(resultsBody.highlightTotal).toBe(20);

    // First thumbnail fetch -> 200 + private Cache-Control + ETag
    const img1 = await guestPhotoImageGet(
      req(
        `/api/guest/events/${event.slug}/photos/${photoIds[0]!}/image?variant=thumb`,
        "GET",
        undefined,
        { cookies: { [GUEST_SESSION_COOKIE]: guest0.token } }
      ),
      { params: Promise.resolve({ slug: event.slug, photoId: photoIds[0]! }) }
    );
    expect(img1.status).toBe(200);
    const etag = img1.headers.get("etag");
    expect(etag).toBeTruthy();
    expect(img1.headers.get("cache-control")).toContain("private");
    expect(img1.headers.get("vary")).toContain("Cookie");

    // Second thumbnail fetch with If-None-Match -> 304 Not Modified (0 bytes!)
    const img304 = await guestPhotoImageGet(
      req(
        `/api/guest/events/${event.slug}/photos/${photoIds[0]!}/image?variant=thumb`,
        "GET",
        undefined,
        {
          cookies: { [GUEST_SESSION_COOKIE]: guest0.token },
          headers: { "if-none-match": etag! },
        }
      ),
      { params: Promise.resolve({ slug: event.slug, photoId: photoIds[0]! }) }
    );
    expect(img304.status).toBe(304);
    expect((await img304.arrayBuffer()).byteLength).toBe(0);

    // Photographer thumbnail ETag -> 304
    const pImg1 = await photographerPhotoImageGet(
      req(
        `/api/events/${event.id}/photos/${photoIds[0]!}/image?variant=thumb`,
        "GET",
        undefined,
        { cookies: studioCookies }
      ),
      { params: Promise.resolve({ eventId: event.id, photoId: photoIds[0]! }) }
    );
    expect(pImg1.status).toBe(200);
    const pEtag = pImg1.headers.get("etag");
    const pImg304 = await photographerPhotoImageGet(
      req(
        `/api/events/${event.id}/photos/${photoIds[0]!}/image?variant=thumb`,
        "GET",
        undefined,
        { cookies: studioCookies, headers: { "if-none-match": pEtag! } }
      ),
      { params: Promise.resolve({ eventId: event.id, photoId: photoIds[0]! }) }
    );
    expect(pImg304.status).toBe(304);
  }, 45_000);

  it("handles face provider timeout/outage gracefully with 503 and preserves session for retry", async () => {
    const signup = await signupPost(
      req("/api/auth/signup", "POST", {
        email: `p6-outage-${generateSecureToken(4)}@example.com`,
        password: "PhotographerPass123!",
        studioName: "Resilient Studio",
      })
    );
    const studioCookies = extractSetCookies(signup);
    const { user } = (await signup.json()) as { user: { id: string } };
    createdUserIds.push(user.id);
    await prisma.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: new Date() },
    });

    const evRes = await createEventPost(
      req(
        "/api/events",
        "POST",
        {
          title: "Outage Recovery Event",
          date: "2026-12-22",
          galleryDurationDays: 30,
          accessMode: "PUBLIC",
          faceSearchEnabled: true,
          faceTermsAccepted: true,
          pricePerPhotoMinor: 50000,
          galleryCapMinor: 300000,
          sponsoredMode: "NONE",
        },
        { cookies: studioCookies }
      )
    );
    const { event } = (await evRes.json()) as { event: { id: string; slug: string } };
    const faceProvider = getFaceProvider() as MockFaceProvider;
    const collectionId = await faceProvider.ensureCollection(event.id);
    await prisma.event.update({
      where: { id: event.id },
      data: { status: "LIVE", faceCollectionId: collectionId },
    });

    const guestToken = generateSecureToken(16);
    const gs = await prisma.guestSession.create({
      data: {
        eventId: event.id,
        sessionTokenHash: sha256Hex(guestToken),
        status: "ACTIVE",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    await prisma.consentRecord.create({
      data: {
        eventId: event.id,
        guestSessionId: gs.id,
        policyVersion: "v1.2",
        purpose: "Find my photos",
      },
    });

    const csrfToken = createCsrfTokenPair().token;

    // Simulate transient provider timeout
    const spy = vi
      .spyOn(faceProvider, "searchBySelfie")
      .mockRejectedValueOnce(Object.assign(new Error("Socket timeout"), { name: "TimeoutError" }));

    const failRes = await guestSearchPost(
      req(
        `/api/guest/events/${event.slug}/search`,
        "POST",
        { source: "demo", demoSeed: "retry-guest" },
        { cookies: { [GUEST_SESSION_COOKIE]: guestToken, [CSRF_COOKIE]: csrfToken } }
      ),
      { params: Promise.resolve({ slug: event.slug }) }
    );
    expect(failRes.status).toBe(503);
    const failBody = (await failRes.json()) as { error: { code: string; message: string } };
    expect(failBody.error.code).toBe("PROVIDER_UNAVAILABLE");
    expect(failBody.error.message).toContain("Try again");
    expect(failBody.error.message).not.toContain("Socket timeout");

    spy.mockRestore();

    // Retry immediately succeeds with session + consent intact
    const retryRes = await guestSearchPost(
      req(
        `/api/guest/events/${event.slug}/search`,
        "POST",
        { source: "demo", demoSeed: "retry-guest" },
        { cookies: { [GUEST_SESSION_COOKIE]: guestToken, [CSRF_COOKIE]: csrfToken } }
      ),
      { params: Promise.resolve({ slug: event.slug }) }
    );
    expect(retryRes.status).toBe(200);
  });

  it("verifies AwsRekognitionProvider and PaystackProvider safety guards, retries, batching, and error mapping", async () => {
    const prevAllowFace = process.env.ALLOW_LIVE_FACE_MATCHING;
    const prevAllowPay = process.env.ALLOW_LIVE_PAYMENTS;
    const prevPaystackKey = process.env.PAYSTACK_SECRET_KEY;

    try {
      // 1. AwsRekognitionProvider blocks when ALLOW_LIVE_FACE_MATCHING=false
      process.env.ALLOW_LIVE_FACE_MATCHING = "false";
      resetEnvCache();
      const blockedRek = new AwsRekognitionProvider();
      await expect(blockedRek.ensureCollection("evt-1")).rejects.toThrow(
        /ALLOW_LIVE_FACE_MATCHING=true/
      );

      // 2. When enabled in sandbox, verifies DetectionAttributes=["ALL"], retries, no-face handling, & 1000-face batching
      process.env.ALLOW_LIVE_FACE_MATCHING = "true";
      resetEnvCache();

      let searchAttempts = 0;
      const sentCommands: Array<{ name: string; input: Record<string, unknown> }> = [];
      const mockClient = {
        send: vi.fn(async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
          const cmdName = cmd.constructor.name;
          sentCommands.push({ name: cmdName, input: cmd.input });

          if (cmdName === "IndexFacesCommand") {
            return {
              FaceRecords: [
                {
                  Face: {
                    FaceId: "rek-face-child",
                    BoundingBox: { Left: 0.1, Top: 0.1, Width: 0.2, Height: 0.2 },
                  },
                  FaceDetail: { AgeRange: { Low: 6, High: 11 } },
                },
              ],
            };
          }
          if (cmdName === "SearchFacesByImageCommand") {
            searchAttempts += 1;
            const bytes = cmd.input.Image as { Bytes: Buffer };
            const tag = bytes.Bytes.toString("utf8");
            if (tag === "throttle-then-ok" && searchAttempts === 1) {
              throw Object.assign(new Error("Rate exceeded"), {
                name: "ThrottlingException",
              });
            }
            if (tag === "no-face") {
              throw Object.assign(
                new Error("There are no faces in the image. Should be at least 1."),
                { name: "InvalidParameterException" }
              );
            }
            if (tag === "too-large") {
              throw Object.assign(new Error("Image too large"), {
                name: "ImageTooLargeException",
              });
            }
            return {
              SearchedFaceBoundingBox: { Left: 0.2, Top: 0.2, Width: 0.3, Height: 0.3 },
              FaceMatches: [
                {
                  Similarity: 97.2,
                  Face: { FaceId: "rek-1", ExternalImageId: "photo-1" },
                },
                {
                  Similarity: 95.0,
                  Face: { FaceId: "rek-opted-out", ExternalImageId: "photo-2" },
                },
              ],
            };
          }
          return {};
        }),
      } as unknown as RekognitionClient;

      const rek = new AwsRekognitionProvider(mockClient);

      const indexed = await rek.indexPhotoFaces({
        collectionId: "fmp_event_test",
        photoId: "photo-child",
        imageBuffer: Buffer.from("img"),
      });
      expect(indexed[0]?.isChildSuspected).toBe(true);
      expect(sentCommands[0]?.input.DetectionAttributes).toEqual(["ALL"]);

      // Retry on ThrottlingException & opt-out suppression
      const searchRes = await rek.searchBySelfie({
        collectionId: "fmp_event_test",
        selfieBuffer: Buffer.from("throttle-then-ok"),
        suppressedFaceIds: ["rek-opted-out"],
      });
      expect(searchAttempts).toBe(2);
      expect(searchRes.detectedSelfieFaceCount).toBe(1);
      expect(searchRes.matches.map((m) => m.externalPhotoId)).toEqual(["photo-1"]);

      // No-face InvalidParameterException -> clean 0-face response
      const noFaceRes = await rek.searchBySelfie({
        collectionId: "fmp_event_test",
        selfieBuffer: Buffer.from("no-face"),
      });
      expect(noFaceRes.detectedSelfieFaceCount).toBe(0);
      expect(noFaceRes.matches).toEqual([]);

      // ImageTooLargeException -> AppError(400)
      await expect(
        rek.searchBySelfie({
          collectionId: "fmp_event_test",
          selfieBuffer: Buffer.from("too-large"),
        })
      ).rejects.toBeInstanceOf(AppError);

      // DeleteFaces batching for 2,500 faces -> 3 batches (1000, 1000, 500)
      const faceIds = Array.from({ length: 2500 }, (_, i) => `f-${i}`);
      await rek.deleteFaces("fmp_event_test", faceIds);
      const deleteCalls = sentCommands.filter((c) => c.name === "DeleteFacesCommand");
      expect(deleteCalls.length).toBe(3);
      expect((deleteCalls[0]?.input.FaceIds as string[]).length).toBe(1000);
      expect((deleteCalls[1]?.input.FaceIds as string[]).length).toBe(1000);
      expect((deleteCalls[2]?.input.FaceIds as string[]).length).toBe(500);

      // 3. PaystackProvider blocks sk_live_* when ALLOW_LIVE_PAYMENTS=false
      process.env.ALLOW_LIVE_PAYMENTS = "false";
      process.env.PAYSTACK_SECRET_KEY = "sk_live_fake_should_block";
      resetEnvCache();
      const paystack = new PaystackProvider();
      await expect(
        paystack.initializeTransaction({
          reference: "FMP-LIVE-BLOCK",
          amountMinor: 50000,
          currency: "NGN",
          email: "guest@example.com",
          callbackUrl: "http://localhost:3000/e/test",
        })
      ).rejects.toThrow(/ALLOW_LIVE_PAYMENTS=true/);
    } finally {
      if (prevAllowFace === undefined) delete process.env.ALLOW_LIVE_FACE_MATCHING;
      else process.env.ALLOW_LIVE_FACE_MATCHING = prevAllowFace;
      if (prevAllowPay === undefined) delete process.env.ALLOW_LIVE_PAYMENTS;
      else process.env.ALLOW_LIVE_PAYMENTS = prevAllowPay;
      if (prevPaystackKey === undefined) delete process.env.PAYSTACK_SECRET_KEY;
      else process.env.PAYSTACK_SECRET_KEY = prevPaystackKey;
      resetEnvCache();
    }
  });
});
