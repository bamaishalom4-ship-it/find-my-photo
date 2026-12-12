import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as signupPost } from "@/app/api/auth/signup/route";
import { POST as rotatePinPost } from "@/app/api/events/[eventId]/pin/route";
import { GET as photoImageGet } from "@/app/api/events/[eventId]/photos/[photoId]/image/route";
import {
  DELETE as deletePhotoRoute,
  PATCH as patchPhotoRoute,
} from "@/app/api/events/[eventId]/photos/[photoId]/route";
import {
  GET as listPhotosGet,
  PATCH as bulkPatchPhotos,
} from "@/app/api/events/[eventId]/photos/route";
import { GET as qrGet } from "@/app/api/events/[eventId]/qr/route";
import { GET as eventGet } from "@/app/api/events/[eventId]/route";
import { GET as signGet } from "@/app/api/events/[eventId]/sign/route";
import { PUT as uploadChunkPut } from "@/app/api/events/[eventId]/uploads/[uploadId]/chunk/route";
import { POST as uploadCompletePost } from "@/app/api/events/[eventId]/uploads/[uploadId]/complete/route";
import { POST as uploadInitPost } from "@/app/api/events/[eventId]/uploads/init/route";
import { GET as uploadStatusGet } from "@/app/api/events/[eventId]/uploads/status/route";
import { GET as listEventsGet, POST as createEventPost } from "@/app/api/events/route";
import { CSRF_COOKIE, CSRF_HEADER } from "@/config/app";
import { sha256Hex, verifyPassword } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { resetRateLimit } from "@/lib/rate-limit";
import {
  getJobQueue,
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

function makeReq(
  path: string,
  method: string,
  body?: unknown,
  opts?: { cookies?: Record<string, string>; rawBody?: Buffer }
) {
  const headers = new Headers();
  headers.set("origin", APP_ORIGIN);
  if (opts?.cookies) {
    headers.set("cookie", buildCookieHeader(opts.cookies));
    const csrf = opts.cookies[CSRF_COOKIE];
    if (csrf) headers.set(CSRF_HEADER, csrf);
  }
  if (opts?.rawBody) {
    headers.set("content-type", "application/octet-stream");
    return new Request(`${APP_ORIGIN}${path}`, {
      method,
      headers,
      body: new Uint8Array(opts.rawBody),
    });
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

async function signupPhotographer(email: string, studioName: string) {
  const res = await signupPost(
    makeReq("/api/auth/signup", "POST", {
      email,
      password: "PhotographerPass123!",
      studioName,
    })
  );
  expect(res.status).toBe(201);
  const cookies = extractSetCookies(res);
  const data = (await res.json()) as { user: { id: string } };
  await prisma.user.update({
    where: { id: data.user.id },
    data: { emailVerifiedAt: new Date() },
  });
  return { userId: data.user.id, cookies };
}

/**
 * Inserts a standard JPEG COM (0xFFFE) comment marker right after SOI (0xFFD8)
 * so we can derive 500 distinct, valid JPEG buffers with unique SHA-256 checksums rapidly.
 */
function makeUniqueJpegVariant(baseJpeg: Buffer, index: number): Buffer {
  const comment = Buffer.from(`TEST_IMG_${String(index).padStart(4, "0")}`, "ascii");
  const len = comment.length + 2;
  const marker = Buffer.alloc(4 + comment.length);
  marker[0] = 0xff;
  marker[1] = 0xfe;
  marker.writeUInt16BE(len, 2);
  comment.copy(marker, 4);
  return Buffer.concat([baseJpeg.subarray(0, 2), marker, baseJpeg.subarray(2)]);
}

describe("Phase 1: Photographer core (events, QR/PDF, gallery, access control, 500-photo resumable upload)", () => {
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

  it("blocks face-search event creation without terms acceptance, supports PIN rotation, real QR PNG, PDF sign, and blocks cross-photographer access", async () => {
    const owner = await signupPhotographer("owner1@studio.example", "Lumen Studio");
    const stranger = await signupPhotographer("stranger@studio.example", "Other Studio");

    // Must block when faceSearchEnabled=true and faceTermsAccepted=false
    const blockedRes = await createEventPost(
      makeReq(
        "/api/events",
        "POST",
        {
          title: "Unaccepted Terms Event",
          date: "2026-12-20",
          galleryDurationDays: 90,
          accessMode: "PIN",
          faceSearchEnabled: true,
          faceTermsAccepted: false,
          pricePerPhotoMinor: 50000,
          galleryCapMinor: 300000,
          sponsoredMode: "NONE",
        },
        { cookies: owner.cookies }
      )
    );
    expect(blockedRes.status).toBe(400);

    // Create valid PIN-protected event
    const createRes = await createEventPost(
      makeReq(
        "/api/events",
        "POST",
        {
          title: "Chidi 40th Birthday",
          date: "2026-12-20",
          galleryDurationDays: 90,
          accessMode: "PIN",
          faceSearchEnabled: true,
          faceTermsAccepted: true,
          childrenSearchable: false,
          allowGallerySelfie: false,
          pricePerPhotoMinor: 50000,
          galleryCapMinor: 300000,
          sponsoredMode: "FREE_HIGHLIGHTS",
        },
        { cookies: owner.cookies }
      )
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      event: { id: string; slug: string; pin: string };
    };
    expect(created.event.slug.length).toBeGreaterThanOrEqual(21);
    expect(created.event.pin).toMatch(/^\d{4}$/);

    // Verify list events returns only owner's events
    const listOwner = await listEventsGet(
      makeReq("/api/events", "GET", undefined, { cookies: owner.cookies })
    );
    const listStranger = await listEventsGet(
      makeReq("/api/events", "GET", undefined, { cookies: stranger.cookies })
    );
    expect(((await listOwner.json()) as { events: unknown[] }).events).toHaveLength(1);
    expect(((await listStranger.json()) as { events: unknown[] }).events).toHaveLength(0);

    // Rotate PIN invalidates the old PIN hash
    const oldPin = created.event.pin;
    const rotRes = await rotatePinPost(
      makeReq(`/api/events/${created.event.id}/pin`, "POST", {}, { cookies: owner.cookies }),
      { params: Promise.resolve({ eventId: created.event.id }) }
    );
    expect(rotRes.status).toBe(200);
    const rotData = (await rotRes.json()) as { pin: string; whatsappMessage: string };
    expect(rotData.pin).toMatch(/^\d{4}$/);
    expect(rotData.whatsappMessage).toContain(`PIN: ${rotData.pin}`);

    const dbEvent = await prisma.event.findUnique({ where: { id: created.event.id } });
    expect(verifyPassword(rotData.pin, dbEvent!.pinHash!)).toBe(true);
    if (rotData.pin !== oldPin) {
      expect(verifyPassword(oldPin, dbEvent!.pinHash!)).toBe(false);
    }

    // Real scannable QR PNG
    const qrRes = await qrGet(
      makeReq(`/api/events/${created.event.id}/qr`, "GET", undefined, {
        cookies: owner.cookies,
      }),
      { params: Promise.resolve({ eventId: created.event.id }) }
    );
    expect(qrRes.status).toBe(200);
    expect(qrRes.headers.get("content-type")).toBe("image/png");
    const qrBuf = Buffer.from(await qrRes.arrayBuffer());
    // PNG magic bytes: 89 50 4E 47
    expect(qrBuf[0]).toBe(0x89);
    expect(qrBuf[1]).toBe(0x50);
    expect(qrBuf[2]).toBe(0x4e);
    expect(qrBuf[3]).toBe(0x47);

    // Print-ready PDF sign
    const signRes = await signGet(
      makeReq(`/api/events/${created.event.id}/sign`, "GET", undefined, {
        cookies: owner.cookies,
      }),
      { params: Promise.resolve({ eventId: created.event.id }) }
    );
    expect(signRes.status).toBe(200);
    expect(signRes.headers.get("content-type")).toBe("application/pdf");
    const pdfBuf = Buffer.from(await signRes.arrayBuffer());
    expect(pdfBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    // Cross-photographer ownership protection: stranger gets 404 on every route
    const strangerEvent = await eventGet(
      makeReq(`/api/events/${created.event.id}`, "GET", undefined, {
        cookies: stranger.cookies,
      }),
      { params: Promise.resolve({ eventId: created.event.id }) }
    );
    const strangerQr = await qrGet(
      makeReq(`/api/events/${created.event.id}/qr`, "GET", undefined, {
        cookies: stranger.cookies,
      }),
      { params: Promise.resolve({ eventId: created.event.id }) }
    );
    const strangerSign = await signGet(
      makeReq(`/api/events/${created.event.id}/sign`, "GET", undefined, {
        cookies: stranger.cookies,
      }),
      { params: Promise.resolve({ eventId: created.event.id }) }
    );
    const strangerPin = await rotatePinPost(
      makeReq(`/api/events/${created.event.id}/pin`, "POST", {}, { cookies: stranger.cookies }),
      { params: Promise.resolve({ eventId: created.event.id }) }
    );
    expect(strangerEvent.status).toBe(404);
    expect(strangerQr.status).toBe(404);
    expect(strangerSign.status).toBe(404);
    expect(strangerPin.status).toBe(404);
  });

  it(
    "uploads 500 test images with forced mid-upload failure & resume, deduplication, watermarked previews, private originals, and gallery controls",
    async () => {
      const owner = await signupPhotographer("bulk@studio.example", "Bulk Studio");
      const stranger = await signupPhotographer("other@studio.example", "Other Studio");

      const createRes = await createEventPost(
        makeReq(
          "/api/events",
          "POST",
          {
            title: "500-Photo Stress Wedding",
            date: "2026-12-22",
            galleryDurationDays: 90,
            accessMode: "PUBLIC",
            faceSearchEnabled: true,
            faceTermsAccepted: true,
            pricePerPhotoMinor: 50000,
            galleryCapMinor: 300000,
            sponsoredMode: "NONE",
          },
          { cookies: owner.cookies }
        )
      );
      const eventId = ((await createRes.json()) as { event: { id: string } }).event.id;

      // Create one valid EXIF-tagged base JPEG (80x100) and derive 500 unique JPEGs
      const baseJpeg = await sharp({
        create: {
          width: 80,
          height: 100,
          channels: 3,
          background: { r: 220, g: 180, b: 140 },
        },
      })
        .withExif({ IFD0: { Artist: "Camera Original EXIF" } })
        .jpeg({ quality: 80 })
        .toBuffer();

      const totalFiles = 500;
      const chunkedFailureIndex = 249; // Force mid-upload failure halfway through the batch

      // 1. Upload file #249 (larger 300x360 multi-chunk JPEG > 2 KiB) with a FORCED FAILURE after chunk 0, then RESUME
      const multiChunkSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="400">
        <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f2c6a0"/><stop offset="100%" stop-color="#0e6b5c"/></linearGradient></defs>
        <rect width="320" height="400" fill="url(#g)"/>
        <circle cx="160" cy="140" r="60" fill="#2f221b"/>
        <text x="20" y="360" font-size="28" fill="#ffffff">MULTI CHUNK RESUME TEST #249</text>
      </svg>`;
      const interruptedBytes = await sharp(Buffer.from(multiChunkSvg, "utf8"))
        .withExif({ IFD0: { Artist: "Camera Original EXIF" } })
        .jpeg({ quality: 92 })
        .toBuffer();
      const interruptedChecksum = sha256Hex(interruptedBytes);
      expect(interruptedBytes.byteLength).toBeGreaterThan(2048);
      const splitChunkSize = Math.ceil(interruptedBytes.byteLength / 2);

      const initInterrupted = await uploadInitPost(
        makeReq(
          `/api/events/${eventId}/uploads/init`,
          "POST",
          {
            filename: "IMG_0249.jpg",
            byteSize: interruptedBytes.byteLength,
            checksum: interruptedChecksum,
            chunkSize: splitChunkSize,
          },
          { cookies: owner.cookies }
        ),
        { params: Promise.resolve({ eventId }) }
      );
      expect(initInterrupted.status).toBe(201);
      const initIntBody = (await initInterrupted.json()) as {
        uploadId: string;
        totalChunks: number;
      };
      expect(initIntBody.totalChunks).toBe(2);

      // Upload ONLY chunk 0, then simulate dropped connection
      const chunk0Res = await uploadChunkPut(
        makeReq(
          `/api/events/${eventId}/uploads/${initIntBody.uploadId}/chunk?index=0`,
          "PUT",
          undefined,
          {
            cookies: owner.cookies,
            rawBody: interruptedBytes.subarray(0, splitChunkSize),
          }
        ),
        { params: Promise.resolve({ eventId, uploadId: initIntBody.uploadId }) }
      );
      expect(chunk0Res.status).toBe(200);

      // Attempting to complete before chunk 1 arrives MUST fail cleanly with missingChunks: [1]
      const prematureComplete = await uploadCompletePost(
        makeReq(
          `/api/events/${eventId}/uploads/${initIntBody.uploadId}/complete`,
          "POST",
          {},
          { cookies: owner.cookies }
        ),
        { params: Promise.resolve({ eventId, uploadId: initIntBody.uploadId }) }
      );
      expect(prematureComplete.status).toBe(400);
      const prematureJson = (await prematureComplete.json()) as {
        error: { code: string; missingChunks: number[] };
      };
      expect(prematureJson.error.code).toBe("INCOMPLETE_UPLOAD");
      expect(prematureJson.error.missingChunks).toEqual([1]);

      // RESUME: call init again with same checksum -> server returns existing uploadId & receivedChunks: [0]
      const resumeRes = await uploadInitPost(
        makeReq(
          `/api/events/${eventId}/uploads/init`,
          "POST",
          {
            filename: "IMG_0249.jpg",
            byteSize: interruptedBytes.byteLength,
            checksum: interruptedChecksum,
            chunkSize: splitChunkSize,
          },
          { cookies: owner.cookies }
        ),
        { params: Promise.resolve({ eventId }) }
      );
      expect(resumeRes.status).toBe(200);
      const resumeJson = (await resumeRes.json()) as {
        resumed: boolean;
        uploadId: string;
        receivedChunks: number[];
      };
      expect(resumeJson.resumed).toBe(true);
      expect(resumeJson.uploadId).toBe(initIntBody.uploadId);
      expect(resumeJson.receivedChunks).toEqual([0]);

      // Upload ONLY the missing chunk 1 and complete
      const chunk1Res = await uploadChunkPut(
        makeReq(
          `/api/events/${eventId}/uploads/${resumeJson.uploadId}/chunk?index=1`,
          "PUT",
          undefined,
          {
            cookies: owner.cookies,
            rawBody: interruptedBytes.subarray(splitChunkSize),
          }
        ),
        { params: Promise.resolve({ eventId, uploadId: resumeJson.uploadId }) }
      );
      expect(chunk1Res.status).toBe(200);

      const resumedComplete = await uploadCompletePost(
        makeReq(
          `/api/events/${eventId}/uploads/${resumeJson.uploadId}/complete`,
          "POST",
          {},
          { cookies: owner.cookies }
        ),
        { params: Promise.resolve({ eventId, uploadId: resumeJson.uploadId }) }
      );
      expect(resumedComplete.status).toBe(202);

      // 2. Upload the remaining 499 unique photos in bounded concurrent batches of 20
      const indices: number[] = [];
      for (let i = 0; i < totalFiles; i++) {
        if (i !== chunkedFailureIndex) indices.push(i);
      }

      const uploadOne = async (idx: number) => {
        const bytes = makeUniqueJpegVariant(baseJpeg, idx);
        const checksum = sha256Hex(bytes);
        const initRes = await uploadInitPost(
          makeReq(
            `/api/events/${eventId}/uploads/init`,
            "POST",
            {
              filename: `IMG_${String(idx).padStart(4, "0")}.jpg`,
              byteSize: bytes.byteLength,
              checksum,
            },
            { cookies: owner.cookies }
          ),
          { params: Promise.resolve({ eventId }) }
        );
        expect(initRes.status).toBe(201);
        const { uploadId } = (await initRes.json()) as { uploadId: string };

        const cRes = await uploadChunkPut(
          makeReq(`/api/events/${eventId}/uploads/${uploadId}/chunk?index=0`, "PUT", undefined, {
            cookies: owner.cookies,
            rawBody: bytes,
          }),
          { params: Promise.resolve({ eventId, uploadId }) }
        );
        expect(cRes.status).toBe(200);

        const doneRes = await uploadCompletePost(
          makeReq(`/api/events/${eventId}/uploads/${uploadId}/complete`, "POST", {}, {
            cookies: owner.cookies,
          }),
          { params: Promise.resolve({ eventId, uploadId }) }
        );
        expect(doneRes.status).toBe(202);
      };

      const batchSize = 20;
      for (let i = 0; i < indices.length; i += batchSize) {
        await Promise.all(indices.slice(i, i + batchSize).map(uploadOne));
      }

      // Drain background job queue (sharp thumbnails + watermarks + face indexing)
      await getJobQueue().drain();

      // Verify all 500 photos are READY and face-indexed
      const statusRes = await uploadStatusGet(
        makeReq(`/api/events/${eventId}/uploads/status`, "GET", undefined, {
          cookies: owner.cookies,
        }),
        { params: Promise.resolve({ eventId }) }
      );
      expect(statusRes.status).toBe(200);
      const statusJson = (await statusRes.json()) as {
        uploaded: number;
        processed: number;
        facesIndexed: number;
        failed: number;
      };
      expect(statusJson.uploaded).toBe(500);
      expect(statusJson.processed).toBe(500);
      expect(statusJson.facesIndexed).toBe(500);
      expect(statusJson.failed).toBe(0);

      // Verify duplicate detection skips re-uploading IMG_0249
      const dupRes = await uploadInitPost(
        makeReq(
          `/api/events/${eventId}/uploads/init`,
          "POST",
          {
            filename: "IMG_0249_DUP.jpg",
            byteSize: interruptedBytes.byteLength,
            checksum: interruptedChecksum,
          },
          { cookies: owner.cookies }
        ),
        { params: Promise.resolve({ eventId }) }
      );
      expect(dupRes.status).toBe(200);
      expect(((await dupRes.json()) as { duplicate: boolean }).duplicate).toBe(true);

      // Verify watermarked preview vs private original
      const samplePhoto = await prisma.photo.findFirst({
        where: { eventId, status: "READY" },
      });
      expect(samplePhoto).not.toBeNull();
      const storage = getStorageProvider();
      const originalBuf = await storage.getObject(samplePhoto!.originalKey);
      const previewBuf = await storage.getObject(samplePhoto!.previewKey);
      expect(originalBuf).not.toBeNull();
      expect(previewBuf).not.toBeNull();
      expect(Buffer.compare(originalBuf!, previewBuf!)).not.toBe(0);
      expect((await sharp(previewBuf!).metadata()).exif).toBeUndefined();

      // Originals are NEVER served by image endpoint; unauthenticated/stranger blocked
      const origAttempt = await photoImageGet(
        makeReq(
          `/api/events/${eventId}/photos/${samplePhoto!.id}/image?variant=original`,
          "GET",
          undefined,
          { cookies: owner.cookies }
        ),
        { params: Promise.resolve({ eventId, photoId: samplePhoto!.id }) }
      );
      expect(origAttempt.status).toBe(403);

      const unauthPreview = await photoImageGet(
        makeReq(
          `/api/events/${eventId}/photos/${samplePhoto!.id}/image?variant=preview`,
          "GET"
        ),
        { params: Promise.resolve({ eventId, photoId: samplePhoto!.id }) }
      );
      expect(unauthPreview.status).toBe(401);

      const strangerPreview = await photoImageGet(
        makeReq(
          `/api/events/${eventId}/photos/${samplePhoto!.id}/image?variant=preview`,
          "GET",
          undefined,
          { cookies: stranger.cookies }
        ),
        { params: Promise.resolve({ eventId, photoId: samplePhoto!.id }) }
      );
      expect(strangerPreview.status).toBe(404);

      // Gallery pagination, highlight/hide toggle, bulk update, and delete
      const galRes = await listPhotosGet(
        makeReq(`/api/events/${eventId}/photos?page=1&limit=48`, "GET", undefined, {
          cookies: owner.cookies,
        }),
        { params: Promise.resolve({ eventId }) }
      );
      expect(galRes.status).toBe(200);
      const galJson = (await galRes.json()) as {
        total: number;
        totalPages: number;
        photos: Array<{ id: string }>;
      };
      expect(galJson.total).toBe(500);
      expect(galJson.totalPages).toBe(11);
      expect(galJson.photos).toHaveLength(48);

      const p1 = galJson.photos[0]!.id;
      const p2 = galJson.photos[1]!.id;

      const patchSingle = await patchPhotoRoute(
        makeReq(
          `/api/events/${eventId}/photos/${p1}`,
          "PATCH",
          { isHighlight: true },
          { cookies: owner.cookies }
        ),
        { params: Promise.resolve({ eventId, photoId: p1 }) }
      );
      expect(patchSingle.status).toBe(200);

      const bulkHide = await bulkPatchPhotos(
        makeReq(
          `/api/events/${eventId}/photos`,
          "PATCH",
          { photoIds: [p1, p2], isHidden: true },
          { cookies: owner.cookies }
        ),
        { params: Promise.resolve({ eventId }) }
      );
      expect(bulkHide.status).toBe(200);

      const delOne = await deletePhotoRoute(
        makeReq(`/api/events/${eventId}/photos/${p1}`, "DELETE", undefined, {
          cookies: owner.cookies,
        }),
        { params: Promise.resolve({ eventId, photoId: p1 }) }
      );
      expect(delOne.status).toBe(200);
      expect(await prisma.photo.count({ where: { eventId, status: "READY" } })).toBe(499);
    },
    120_000
  );
});
