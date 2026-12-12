import { NextResponse } from "next/server";
import { z } from "zod";
import { t } from "@/i18n";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import {
  evaluateEventAvailability,
  requireAuthorizedGuestSession,
} from "@/lib/guest-auth";
import { detectAllowedImageMagic } from "@/lib/image";
import { logger } from "@/lib/logger";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { getFaceProvider } from "@/providers";
import { MockFaceProvider } from "@/providers/face/mock";

const MAX_SELFIE_BYTES = 10 * 1024 * 1024; // 10 MB

const searchJsonSchema = z.object({
  source: z.enum(["camera", "gallery", "demo"]).default("camera"),
  imageBase64: z.string().optional(),
  demoSeed: z.string().max(64).optional(),
  isChildSearch: z.boolean().optional().default(false),
  guardianConsentAccepted: z.boolean().optional().default(false),
  personLabel: z.enum(["self", "spouse", "parent", "child"]).optional().default("self"),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    assertCsrfProtection(request);
    const { slug } = await context.params;
    const ip = getClientIp(request);

    const event = await prisma.event.findUnique({
      where: { slug },
      include: {
        optOuts: { select: { suppressionEntry: true } },
      },
    });
    if (!event) {
      throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
    }
    if (evaluateEventAvailability(event) !== "READY") {
      throw new AppError(403, "EVENT_UNAVAILABLE", "This event gallery is not open.");
    }
    if (!event.faceSearchEnabled || event.faceDataPurgedAt) {
      throw new AppError(
        403,
        "FACE_SEARCH_DISABLED",
        "Selfie search is not enabled for this event."
      );
    }

    const guestSession = await requireAuthorizedGuestSession(request, event.id);

    // Mandatory consent check before ANY biometric processing
    const consentCount = await prisma.consentRecord.count({
      where: { eventId: event.id, guestSessionId: guestSession.id },
    });
    if (consentCount === 0) {
      throw new AppError(
        400,
        "CONSENT_REQUIRED",
        "Please accept the privacy consent before taking a selfie."
      );
    }

    const body = searchJsonSchema.parse(await request.json());

    // Gallery upload policy + stricter rate limit
    if (body.source === "gallery" && !event.allowGallerySelfie) {
      throw new AppError(
        403,
        "GALLERY_SELFIE_DISABLED",
        "Gallery selfie upload is disabled for this event. Please use your live camera."
      );
    }

    // Children searchability policy
    if (body.isChildSearch || body.personLabel === "child") {
      if (!event.childrenSearchable) {
        throw new AppError(
          403,
          "CHILDREN_NOT_SEARCHABLE",
          "Searching for children's photos by face is turned off for this event. Use 'Ask the photographer to find me' instead."
        );
      }
      if (!body.guardianConsentAccepted) {
        throw new AppError(
          400,
          "GUARDIAN_CONSENT_REQUIRED",
          "Parent or guardian consent is required before searching for a child."
        );
      }
    }

    // Rate limiting: stricter for gallery uploads than live camera
    const sessionLimit = body.source === "gallery" ? 4 : 12;
    const ipLimit = body.source === "gallery" ? 8 : 25;

    const rlSession = checkRateLimit(`search:sess:${guestSession.id}:${body.source}`, {
      limit: sessionLimit,
      windowMs: 15 * 60 * 1000,
    });
    const rlIp = checkRateLimit(`search:ip:${event.id}:${ip}:${body.source}`, {
      limit: ipLimit,
      windowMs: 15 * 60 * 1000,
    });

    if (!rlSession.allowed || !rlIp.allowed) {
      throw new AppError(429, "RATE_LIMITED", t("common.rateLimited"));
    }

    const faceProvider = getFaceProvider();
    let selfieBuffer: Buffer;

    if (body.source === "demo") {
      if (faceProvider.name !== "mock") {
        throw new AppError(
          403,
          "DEMO_SELFIE_DISABLED",
          "Demo selfie is only available in sandbox mode."
        );
      }
      selfieBuffer = Buffer.from(`demo-selfie-${body.demoSeed || "guest-1"}`, "utf8");
    } else {
      if (!body.imageBase64) {
        throw new AppError(400, "SELFIE_REQUIRED", "Please capture a selfie first.");
      }
      const cleaned = body.imageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
      selfieBuffer = Buffer.from(cleaned, "base64");
      if (selfieBuffer.byteLength === 0 || selfieBuffer.byteLength > MAX_SELFIE_BYTES) {
        throw new AppError(400, "INVALID_SELFIE_SIZE", "Selfie image is invalid or too large.");
      }
      const mime = detectAllowedImageMagic(selfieBuffer);
      if (!mime) {
        throw new AppError(
          400,
          "INVALID_SELFIE_TYPE",
          "Please upload or capture a valid JPEG, PNG, WebP, or HEIC photo."
        );
      }
    }

    let collectionId = event.faceCollectionId;
    if (!collectionId) {
      collectionId = await faceProvider.ensureCollection(event.id);
      await prisma.event.update({
        where: { id: event.id },
        data: { faceCollectionId: collectionId },
      });
    }

    // In-memory search ONLY — selfie bytes are NEVER stored to disk or DB.
    const suppressedFaceIds = event.optOuts.map((o) => o.suppressionEntry);
    let searchResult: Awaited<ReturnType<typeof faceProvider.searchBySelfie>>;
    try {
      searchResult = await faceProvider.searchBySelfie({
        collectionId,
        selfieBuffer,
        suppressedFaceIds,
        allowChildren: event.childrenSearchable,
      });
    } catch (providerErr) {
      if (providerErr instanceof AppError) {
        throw providerErr;
      }
      logger.error("face_provider_search_failed", {
        eventId: event.id,
        provider: faceProvider.name,
        errorName: providerErr instanceof Error ? providerErr.name : "UnknownError",
      });
      throw new AppError(
        503,
        "PROVIDER_UNAVAILABLE",
        "Photo matching is temporarily busy. Please tap Try again — your session is saved."
      );
    }

    if (searchResult.detectedSelfieFaceCount > 1) {
      return NextResponse.json(
        {
          ok: false,
          code: "MULTIPLE_FACES_IN_SELFIE",
          message:
            "We detected more than one face in your selfie. Please retake with only your face in the frame.",
          detectedFaceCount: searchResult.detectedSelfieFaceCount,
        },
        { status: 422 }
      );
    }

    let matchedEntries = searchResult.matches;

    // In mock mode, ONLY if the in-memory mock collection is completely empty (e.g. seeded in a separate CLI process),
    // deterministically select matching photos from this event's DB FaceRecords respecting opt-outs & children setting.
    if (
      faceProvider instanceof MockFaceProvider &&
      faceProvider.getCollectionSize(collectionId) === 0 &&
      matchedEntries.length === 0
    ) {
      const dbFaces = await prisma.faceRecord.findMany({
        where: {
          eventId: event.id,
          providerFaceId: { notIn: suppressedFaceIds },
          ...(event.childrenSearchable ? {} : { isChildSuspected: false }),
          photo: { status: "READY", isHidden: false },
        },
        select: { providerFaceId: true, photoId: true },
        take: 100,
      });

      // Return deterministic subset for mock demo unless explicitly requesting a zero-match seed
      if (body.demoSeed !== "no-match" && dbFaces.length > 0) {
        const seenPhotos = new Set<string>();
        matchedEntries = [];
        for (const f of dbFaces) {
          if (seenPhotos.has(f.photoId)) continue;
          seenPhotos.add(f.photoId);
          matchedEntries.push({
            providerFaceId: f.providerFaceId,
            externalPhotoId: f.photoId,
            similarity: 95.5,
          });
        }
      }
    }

    // Filter strictly to READY, non-hidden photos belonging to THIS event
    const candidateIds = Array.from(
      new Set(matchedEntries.map((m) => m.externalPhotoId))
    );
    const validPhotos =
      candidateIds.length > 0
        ? await prisma.photo.findMany({
            where: {
              eventId: event.id,
              id: { in: candidateIds },
              status: "READY",
              isHidden: false,
            },
            select: { id: true },
          })
        : [];

    const validPhotoSet = new Set(validPhotos.map((p) => p.id));
    const bestSimilarityByPhoto = new Map<string, number>();
    for (const m of matchedEntries) {
      if (!validPhotoSet.has(m.externalPhotoId)) continue;
      const prev = bestSimilarityByPhoto.get(m.externalPhotoId) ?? 0;
      if (m.similarity > prev) {
        bestSimilarityByPhoto.set(m.externalPhotoId, m.similarity);
      }
    }

    // Bulk-upsert MatchResults in 2 queries without resurrecting previously REJECTED ("Not me") matches.
    const matchedPhotoIds = Array.from(bestSimilarityByPhoto.keys());
    if (matchedPhotoIds.length > 0) {
      const existingMatches = await prisma.matchResult.findMany({
        where: {
          guestSessionId: guestSession.id,
          photoId: { in: matchedPhotoIds },
        },
        select: { id: true, photoId: true, state: true, similarity: true },
      });
      const existingByPhoto = new Map(existingMatches.map((m) => [m.photoId, m]));

      const toInsert: Array<{
        guestSessionId: string;
        photoId: string;
        similarity: number;
        state: "SUGGESTED";
      }> = [];
      const toUpdate: Array<{ id: string; similarity: number }> = [];

      for (const [photoId, similarity] of bestSimilarityByPhoto.entries()) {
        const existing = existingByPhoto.get(photoId);
        if (!existing) {
          toInsert.push({
            guestSessionId: guestSession.id,
            photoId,
            similarity,
            state: "SUGGESTED",
          });
        } else if (existing.state !== "REJECTED" && existing.similarity !== similarity) {
          toUpdate.push({ id: existing.id, similarity });
        }
      }

      if (toInsert.length > 0) {
        await prisma.matchResult.createMany({
          data: toInsert,
          skipDuplicates: true,
        });
      }
      if (toUpdate.length > 0) {
        await prisma.$transaction(
          toUpdate.map((u) =>
            prisma.matchResult.update({
              where: { id: u.id },
              data: { similarity: u.similarity },
            })
          )
        );
      }
    }

    await prisma.guestSession.update({
      where: { id: guestSession.id },
      data: { lastSearchedAt: new Date() },
    });

    const activeMatchCount = await prisma.matchResult.count({
      where: {
        guestSessionId: guestSession.id,
        state: { not: "REJECTED" },
        photo: { status: "READY", isHidden: false },
      },
    });

    logger.info("guest_selfie_searched", {
      eventId: event.id,
      guestSessionId: guestSession.id,
      source: body.source,
      matchCount: activeMatchCount,
    });

    return NextResponse.json({
      ok: true,
      matchCount: activeMatchCount,
    });
  } catch (error) {
    return handleApiError(error, "POST /api/guest/events/[slug]/search");
  }
}
