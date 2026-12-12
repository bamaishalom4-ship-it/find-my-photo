import { prisma } from "./db";
import { getFaceProvider, getStorageProvider } from "@/providers";
import { logger } from "./logger";

/**
 * Hard-deletes a photo's private original, watermarked preview, thumbnail,
 * face provider entries, and database rows, then records a PII-free audit entry.
 */
export async function hardDeletePhoto(params: {
  photoId: string;
  actor: string;
}): Promise<{ deletedFaceCount: number; deletedStorageKeys: number }> {
  const photo = await prisma.photo.findUnique({
    where: { id: params.photoId },
    include: {
      event: { select: { id: true, faceCollectionId: true } },
      faceRecords: true,
    },
  });

  if (!photo) {
    return { deletedFaceCount: 0, deletedStorageKeys: 0 };
  }

  const faceProvider = getFaceProvider();
  const storageProvider = getStorageProvider();

  const providerFaceIds = photo.faceRecords.map((f) => f.providerFaceId);
  if (photo.event.faceCollectionId && providerFaceIds.length > 0) {
    await faceProvider.deleteFaces(photo.event.faceCollectionId, providerFaceIds);
  }

  const keys = [photo.originalKey, photo.previewKey, photo.thumbKey].filter(Boolean);
  for (const key of keys) {
    await storageProvider.deleteObject(key);
  }

  await prisma.$transaction([
    prisma.faceRecord.deleteMany({ where: { photoId: photo.id } }),
    prisma.matchResult.deleteMany({ where: { photoId: photo.id } }),
    prisma.photo.delete({ where: { id: photo.id } }),
    prisma.auditLog.create({
      data: {
        actor: params.actor,
        action: "PHOTO_HARD_DELETED",
        entity: "Photo",
        entityId: photo.id,
        metadata: {
          eventId: photo.eventId,
          deletedFaceCount: providerFaceIds.length,
          deletedStorageKeys: keys.length,
        },
      },
    }),
  ]);

  logger.info("photo_hard_deleted", {
    photoId: photo.id,
    eventId: photo.eventId,
    deletedFaceCount: providerFaceIds.length,
  });

  return {
    deletedFaceCount: providerFaceIds.length,
    deletedStorageKeys: keys.length,
  };
}

/**
 * Hard-deletes a guest session's biometric search results, temporary selfie reference
 * (if any), and personal linkage, then writes a PII-free audit entry.
 */
export async function hardDeleteGuestSessionData(params: {
  guestSessionId: string;
  actor: string;
  tempSelfieKey?: string;
}): Promise<{ deletedMatches: number }> {
  const session = await prisma.guestSession.findUnique({
    where: { id: params.guestSessionId },
    select: { id: true, eventId: true },
  });

  if (!session) {
    return { deletedMatches: 0 };
  }

  if (params.tempSelfieKey) {
    await getStorageProvider().deleteObject(params.tempSelfieKey);
  }

  const now = new Date();
  const [deletedMatches] = await prisma.$transaction([
    prisma.matchResult.deleteMany({ where: { guestSessionId: session.id } }),
    prisma.guestSession.update({
      where: { id: session.id },
      data: {
        phoneHash: null,
        status: "DELETED",
        selfieDeletedAt: now,
        deletedAt: now,
      },
    }),
    prisma.auditLog.create({
      data: {
        actor: params.actor,
        action: "GUEST_DATA_HARD_DELETED",
        entity: "GuestSession",
        entityId: session.id,
        metadata: {
          eventId: session.eventId,
        },
      },
    }),
  ]);

  logger.info("guest_data_hard_deleted", {
    guestSessionId: session.id,
    eventId: session.eventId,
    deletedMatches: deletedMatches.count,
  });

  return { deletedMatches: deletedMatches.count };
}
