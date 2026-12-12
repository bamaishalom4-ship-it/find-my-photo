import { prisma } from "./db";
import { hardDeleteGuestSessionData } from "./deletion";
import { processUploadedPhoto } from "./image";
import { logger, reportError } from "./logger";
import { reconcilePendingPurchases } from "./payments";
import { purgeEventFaceData } from "./privacy";
import { getFaceProvider, getJobQueue, getStorageProvider } from "@/providers";

let registeredQueueRef: unknown = null;

export function getStagingStorageKey(eventId: string, uploadSessionId: string): string {
  return `staging/${eventId}/${uploadSessionId}.raw`;
}

export function getChunkStorageKey(
  eventId: string,
  uploadSessionId: string,
  chunkIndex: number
): string {
  return `staging/${eventId}/${uploadSessionId}/chunk_${String(chunkIndex).padStart(6, "0")}`;
}

/**
 * Ensures background job handlers for photo processing and face indexing are registered
 * on the active JobQueue instance.
 */
export function ensureJobHandlersRegistered(): void {
  const queue = getJobQueue();
  if (registeredQueueRef === queue) {
    return;
  }

  queue.registerHandler("photo.process", async ({ eventId, photoId }) => {
    const storage = getStorageProvider();
    const photo = await prisma.photo.findFirst({
      where: { id: photoId, eventId },
      include: {
        event: {
          include: {
            owner: { include: { studioProfile: true } },
          },
        },
      },
    });

    if (!photo) {
      return;
    }

    const uploadSession = await prisma.uploadSession.findFirst({
      where: { photoId: photo.id, eventId },
    });

    const stagingKey = uploadSession
      ? getStagingStorageKey(eventId, uploadSession.id)
      : null;

    try {
      await prisma.photo.update({
        where: { id: photo.id },
        data: { status: "PROCESSING" },
      });

      if (!stagingKey) {
        throw new Error("Missing staging upload key");
      }

      const rawBuffer = await storage.getObject(stagingKey);
      if (!rawBuffer) {
        throw new Error("Staged photo bytes not found");
      }

      const studioLabel =
        photo.event.owner.studioProfile?.displayName || "PREVIEW";

      const processed = await processUploadedPhoto(rawBuffer, studioLabel);

      await storage.putObject({
        key: photo.originalKey,
        body: processed.originalBuffer,
        contentType: "image/jpeg",
      });
      await storage.putObject({
        key: photo.previewKey,
        body: processed.previewBuffer,
        contentType: "image/jpeg",
      });
      await storage.putObject({
        key: photo.thumbKey,
        body: processed.thumbBuffer,
        contentType: "image/jpeg",
      });

      await storage.deleteObject(stagingKey);

      await prisma.photo.update({
        where: { id: photo.id },
        data: {
          width: processed.width,
          height: processed.height,
          byteSize: processed.originalBuffer.byteLength,
          status: "READY",
        },
      });

      if (uploadSession) {
        await prisma.uploadSession.update({
          where: { id: uploadSession.id },
          data: { status: "COMPLETED", errorMessage: null },
        });
      }

      logger.info("photo_processed", { eventId, photoId: photo.id });

      if (photo.event.faceSearchEnabled) {
        await getJobQueue().enqueue("photo.index_faces", {
          eventId,
          photoId: photo.id,
        });
      }
    } catch (err) {
      if (stagingKey) {
        await storage.deleteObject(stagingKey).catch(() => {});
      }
      await prisma.photo
        .update({
          where: { id: photo.id },
          data: { status: "FAILED" },
        })
        .catch(() => {});
      if (uploadSession) {
        await prisma.uploadSession
          .update({
            where: { id: uploadSession.id },
            data: {
              status: "FAILED",
              errorMessage: "Image processing failed.",
            },
          })
          .catch(() => {});
      }
      reportError(err, { job: "photo.process", eventId, photoId });
    }
  });

  queue.registerHandler("photo.index_faces", async ({ eventId, photoId }) => {
    const storage = getStorageProvider();
    const faceProvider = getFaceProvider();

    const photo = await prisma.photo.findFirst({
      where: { id: photoId, eventId, status: "READY" },
      include: { event: true },
    });

    if (!photo || !photo.event.faceSearchEnabled) {
      return;
    }

    try {
      let collectionId = photo.event.faceCollectionId;
      if (!collectionId) {
        collectionId = await faceProvider.ensureCollection(eventId);
        await prisma.event.update({
          where: { id: eventId },
          data: { faceCollectionId: collectionId },
        });
      }

      const previewBytes = await storage.getObject(photo.previewKey);
      if (!previewBytes) {
        throw new Error("Preview bytes unavailable for face indexing");
      }

      const faces = await faceProvider.indexPhotoFaces({
        collectionId,
        photoId: photo.id,
        imageBuffer: previewBytes,
      });

      await prisma.$transaction(async (tx) => {
        await tx.faceRecord.deleteMany({ where: { photoId: photo.id } });
        if (faces.length > 0) {
          await tx.faceRecord.createMany({
            data: faces.map((f) => ({
              photoId: photo.id,
              eventId,
              providerFaceId: f.providerFaceId,
              boundingBox: f.boundingBox,
              isChildSuspected: f.isChildSuspected,
            })),
          });
        }
        await tx.photo.update({
          where: { id: photo.id },
          data: {
            faceCount: faces.length,
            facesIndexed: true,
          },
        });
      });

      logger.info("photo_faces_indexed", {
        eventId,
        photoId: photo.id,
        faceCount: faces.length,
      });
    } catch (err) {
      reportError(err, { job: "photo.index_faces", eventId, photoId });
    }
  });

  queue.registerHandler("payment.reconcile", async ({ olderThanMinutes }) => {
    const summary = await reconcilePendingPurchases(olderThanMinutes);
    logger.info("payment_reconciliation_finished", summary);
  });

  queue.registerHandler("privacy.delete_guest", async ({ guestSessionId, actor }) => {
    await hardDeleteGuestSessionData({ guestSessionId, actor });
  });

  queue.registerHandler("privacy.purge_event_faces", async ({ eventId, actor }) => {
    await purgeEventFaceData({ eventId, actor });
  });

  registeredQueueRef = queue;
}
