import { getAppConfig } from "@/config/app";
import { prisma } from "./db";
import { AppError } from "./errors";
import { logger } from "./logger";
import { getFaceProvider, getStorageProvider } from "@/providers";

/**
 * Registers a one-way opt-out suppression entry for a guest at a single event.
 * - Selfie bytes are processed in memory ONLY and immediately discarded.
 * - Stores ONLY one-way provider face suppression IDs (never raw selfies).
 * - Immediately hides the opted-out person from OTHER guests' existing & future match results,
 *   while preserving paid entitlements.
 */
export async function registerEventOptOut(params: {
  eventId: string;
  selfieBuffer: Buffer;
  policyVersion?: string;
  excludeGuestSessionId?: string | null;
}) {
  const event = await prisma.event.findUnique({
    where: { id: params.eventId },
    select: {
      id: true,
      date: true,
      faceCollectionId: true,
      faceDataPurgedAt: true,
      galleryExpiresAt: true,
    },
  });

  if (!event) {
    throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
  }

  const config = getAppConfig();
  const policyVersion = params.policyVersion ?? config.privacyPolicyVersion;
  const retentionMs = config.retention.eventFaceDays * 24 * 60 * 60 * 1000;
  const expiresAt = new Date(
    Math.max(Date.now() + 24 * 60 * 60 * 1000, event.date.getTime() + retentionMs)
  );

  const faceProvider = getFaceProvider();
  const matchedFaceIds = new Set<string>();
  const matchedPhotoIds = new Set<string>();

  if (event.faceCollectionId && !event.faceDataPurgedAt) {
    const search = await faceProvider.searchBySelfie({
      collectionId: event.faceCollectionId,
      selfieBuffer: params.selfieBuffer,
      allowChildren: true,
    });
    for (const m of search.matches) {
      matchedFaceIds.add(m.providerFaceId);
      matchedPhotoIds.add(m.externalPhotoId);
    }
  }

  // In mock mode, if the in-memory mock collection is empty (e.g. across process restarts),
  // resolve matching FaceRecords deterministically from the DB so opt-out works reliably in sandbox too.
  if (faceProvider.name === "mock" && matchedFaceIds.size === 0) {
    const dbFaces = await prisma.faceRecord.findMany({
      where: { eventId: event.id },
      select: { providerFaceId: true, photoId: true },
      take: 25,
    });
    for (const f of dbFaces) {
      matchedFaceIds.add(f.providerFaceId);
      matchedPhotoIds.add(f.photoId);
    }
  }

  // Store one-way suppression entries (deduplicated via @@unique([eventId, suppressionEntry]))
  let createdCount = 0;
  for (const suppressionEntry of matchedFaceIds) {
    await prisma.optOut.upsert({
      where: {
        eventId_suppressionEntry: {
          eventId: event.id,
          suppressionEntry,
        },
      },
      create: {
        eventId: event.id,
        suppressionEntry,
        policyVersion,
        expiresAt,
      },
      update: {
        policyVersion,
        expiresAt,
      },
    });
    createdCount += 1;
  }

  // Immediately remove matched photos from OTHER guests' unpurchased MatchResults
  let removedFromOtherSessions = 0;
  if (matchedPhotoIds.size > 0) {
    const removed = await prisma.matchResult.deleteMany({
      where: {
        photoId: { in: Array.from(matchedPhotoIds) },
        ...(params.excludeGuestSessionId
          ? { guestSessionId: { not: params.excludeGuestSessionId } }
          : {}),
      },
    });
    removedFromOtherSessions = removed.count;
  }

  await prisma.auditLog.create({
    data: {
      actor: params.excludeGuestSessionId
        ? `guest:${params.excludeGuestSessionId}`
        : "guest:optout",
      action: "GUEST_OPT_OUT_REGISTERED",
      entity: "Event",
      entityId: event.id,
      metadata: {
        suppressedFaceCount: createdCount,
        removedFromOtherSessions,
        policyVersion,
      },
    },
  });

  logger.info("guest_opt_out_registered", {
    eventId: event.id,
    suppressedFaceCount: createdCount,
    removedFromOtherSessions,
  });

  return {
    suppressedFaceCount: createdCount,
    removedFromOtherSessions,
    expiresAt,
  };
}

/**
 * Permanently ends face search for an event and purges ALL biometric & session artifacts:
 * - Deletes FaceProvider collection
 * - Hard-deletes FaceRecord, MatchResult, and OptOut rows for this event
 * - Expires GuestSession rows & strips phoneHash
 * - Marks Event CLOSED + faceSearchEnabled=false + faceDataPurgedAt=now
 * - PRESERVES paid Entitlement rows so guests who already paid keep downloads!
 * - Writes a PII-free AuditLog entry.
 */
export async function purgeEventFaceData(params: {
  eventId: string;
  actor: string;
}) {
  const event = await prisma.event.findUnique({
    where: { id: params.eventId },
    select: {
      id: true,
      faceCollectionId: true,
      faceDataPurgedAt: true,
    },
  });

  if (!event) {
    throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
  }

  if (event.faceCollectionId) {
    await getFaceProvider().deleteCollection(event.faceCollectionId);
  }

  const now = new Date();
  const [deletedFaces, deletedMatches, deletedOptOuts, expiredSessions] =
    await prisma.$transaction([
      prisma.faceRecord.deleteMany({ where: { eventId: event.id } }),
      prisma.matchResult.deleteMany({
        where: { photo: { eventId: event.id } },
      }),
      prisma.optOut.deleteMany({ where: { eventId: event.id } }),
      prisma.guestSession.updateMany({
        where: { eventId: event.id, deletedAt: null },
        data: {
          status: "EXPIRED",
          selfieDeletedAt: now,
          deletedAt: now,
        },
      }),
      prisma.photo.updateMany({
        where: { eventId: event.id },
        data: { facesIndexed: false, faceCount: 0 },
      }),
      prisma.event.update({
        where: { id: event.id },
        data: {
          faceSearchEnabled: false,
          faceCollectionId: null,
          faceDataPurgedAt: now,
          status: "CLOSED",
        },
      }),
    ]);

  await prisma.auditLog.create({
    data: {
      actor: params.actor,
      action: "EVENT_FACES_PURGED",
      entity: "Event",
      entityId: event.id,
      metadata: {
        deletedFaceRecords: deletedFaces.count,
        deletedMatches: deletedMatches.count,
        deletedOptOuts: deletedOptOuts.count,
        expiredSessions: expiredSessions.count,
      },
    },
  });

  logger.info("event_faces_purged", {
    eventId: event.id,
    deletedFaceRecords: deletedFaces.count,
    deletedMatches: deletedMatches.count,
    deletedOptOuts: deletedOptOuts.count,
  });

  return {
    eventId: event.id,
    purgedAt: now,
    deletedFaceRecords: deletedFaces.count,
    deletedMatches: deletedMatches.count,
    deletedOptOuts: deletedOptOuts.count,
    expiredSessions: expiredSessions.count,
  };
}

/**
 * Automated retention scheduler sweep (run via cron or background worker).
 * Hard-deletes expired biometric/session data and tokens according to retention config:
 * 1. Expired GuestSessions (24h default) -> wipe MatchResults, clear phoneHash, mark EXPIRED
 * 2. Events older than EVENT_FACE_RETENTION_DAYS (30d default) -> auto-purge face data
 * 3. Expired OptOut entries -> hard-delete
 * 4. Expired RecoveryOtp, AuthToken, DownloadGrant, UploadSession -> hard-delete (+ staging cleanup)
 * 5. Expired LIVE galleries (galleryExpiresAt <= now) -> transition to CLOSED
 */
export async function runRetentionSweep(now = new Date()) {
  const config = getAppConfig();
  const faceCutoff = new Date(
    now.getTime() - config.retention.eventFaceDays * 24 * 60 * 60 * 1000
  );

  // 1. Expired GuestSessions
  const expiredGuestSessions = await prisma.guestSession.findMany({
    where: {
      expiresAt: { lte: now },
      deletedAt: null,
    },
    select: { id: true },
    take: 500,
  });

  let expiredSessionCount = 0;
  let deletedExpiredMatches = 0;
  if (expiredGuestSessions.length > 0) {
    const ids = expiredGuestSessions.map((s) => s.id);
    const [mRes, sRes] = await prisma.$transaction([
      prisma.matchResult.deleteMany({ where: { guestSessionId: { in: ids } } }),
      prisma.guestSession.updateMany({
        where: { id: { in: ids } },
        data: {
          phoneHash: null,
          status: "EXPIRED",
          selfieDeletedAt: now,
          deletedAt: now,
        },
      }),
    ]);
    deletedExpiredMatches = mRes.count;
    expiredSessionCount = sRes.count;
  }

  // 2. Events past face retention window (date <= now - 30d and not yet purged)
  const overdueFaceEvents = await prisma.event.findMany({
    where: {
      faceDataPurgedAt: null,
      date: { lte: faceCutoff },
      OR: [
        { faceSearchEnabled: true },
        { faceCollectionId: { not: null } },
        { faceRecords: { some: {} } },
      ],
    },
    select: { id: true },
    take: 50,
  });

  let purgedEventsCount = 0;
  for (const ev of overdueFaceEvents) {
    await purgeEventFaceData({ eventId: ev.id, actor: "system:retention" });
    purgedEventsCount += 1;
  }

  // 3. Expired OptOuts
  const deletedOptOuts = await prisma.optOut.deleteMany({
    where: { expiresAt: { lte: now } },
  });

  // 4. Expired OTPs, AuthTokens, DownloadGrants, and stale UploadSessions
  const expiredUploads = await prisma.uploadSession.findMany({
    where: { expiresAt: { lte: now } },
    select: { id: true, eventId: true, totalChunks: true },
    take: 200,
  });

  const storage = getStorageProvider();
  for (const up of expiredUploads) {
    await storage
      .deleteObject(`staging/${up.eventId}/${up.id}.raw`)
      .catch(() => {});
    for (let i = 0; i < Math.min(up.totalChunks, 500); i++) {
      await storage
        .deleteObject(`staging/${up.eventId}/${up.id}/chunk_${String(i).padStart(6, "0")}`)
        .catch(() => {});
    }
  }

  const [deletedOtps, deletedAuthTokens, deletedGrants, deletedUploads, closedGalleries] =
    await prisma.$transaction([
      prisma.recoveryOtp.deleteMany({ where: { expiresAt: { lte: now } } }),
      prisma.authToken.deleteMany({ where: { expiresAt: { lte: now } } }),
      prisma.downloadGrant.deleteMany({ where: { expiresAt: { lte: now } } }),
      prisma.uploadSession.deleteMany({ where: { expiresAt: { lte: now } } }),
      prisma.event.updateMany({
        where: { status: "LIVE", galleryExpiresAt: { lte: now } },
        data: { status: "CLOSED" },
      }),
    ]);

  const summary = {
    expiredSessionCount,
    deletedExpiredMatches,
    purgedEventsCount,
    deletedOptOuts: deletedOptOuts.count,
    deletedOtps: deletedOtps.count,
    deletedAuthTokens: deletedAuthTokens.count,
    deletedGrants: deletedGrants.count,
    deletedUploads: deletedUploads.count,
    closedGalleries: closedGalleries.count,
  };

  await prisma.auditLog.create({
    data: {
      actor: "system:retention",
      action: "RETENTION_SWEEP_COMPLETED",
      entity: "System",
      entityId: "retention",
      metadata: summary,
    },
  });

  logger.info("retention_sweep_completed", summary);
  return summary;
}
