import { NextResponse } from "next/server";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { generateUnguessableSlug, sha256Hex } from "@/lib/crypto";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { detectAllowedImageMagic } from "@/lib/image";
import {
  ensureJobHandlersRegistered,
  getChunkStorageKey,
  getStagingStorageKey,
} from "@/lib/jobs";
import { getJobQueue, getStorageProvider } from "@/providers";

export async function POST(
  request: Request,
  context: { params: Promise<{ eventId: string; uploadId: string }> }
) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const { eventId, uploadId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const uploadSession = await prisma.uploadSession.findFirst({
      where: {
        id: uploadId,
        eventId: event.id,
        ownerId: session.userId,
      },
    });

    if (!uploadSession) {
      throw new AppError(404, "UPLOAD_NOT_FOUND", "Upload session not found.");
    }

    if (uploadSession.status === "COMPLETED" || uploadSession.status === "PROCESSING") {
      return NextResponse.json({
        ok: true,
        photoId: uploadSession.photoId,
        status: uploadSession.status,
      });
    }

    const received = new Set(uploadSession.receivedChunks);
    const missingChunks: number[] = [];
    for (let i = 0; i < uploadSession.totalChunks; i++) {
      if (!received.has(i)) missingChunks.push(i);
    }

    if (missingChunks.length > 0) {
      return NextResponse.json(
        {
          error: {
            code: "INCOMPLETE_UPLOAD",
            message: "Some upload chunks are missing. Resume uploading them first.",
            missingChunks,
          },
        },
        { status: 400 }
      );
    }

    const storage = getStorageProvider();
    const chunkBuffers: Buffer[] = [];
    for (let i = 0; i < uploadSession.totalChunks; i++) {
      const chunkKey = getChunkStorageKey(event.id, uploadSession.id, i);
      const buf = await storage.getObject(chunkKey);
      if (!buf) {
        throw new AppError(400, "MISSING_CHUNK_DATA", `Chunk ${i} data is missing.`);
      }
      chunkBuffers.push(buf);
    }

    const combined = Buffer.concat(chunkBuffers);
    const actualChecksum = sha256Hex(combined);
    if (actualChecksum !== uploadSession.checksum) {
      throw new AppError(
        400,
        "CHECKSUM_MISMATCH",
        "Uploaded file checksum did not match. Please retry."
      );
    }

    const mime = detectAllowedImageMagic(combined);
    if (!mime) {
      // Clean up invalid chunks immediately
      for (let i = 0; i < uploadSession.totalChunks; i++) {
        await storage
          .deleteObject(getChunkStorageKey(event.id, uploadSession.id, i))
          .catch(() => {});
      }
      await prisma.uploadSession.update({
        where: { id: uploadSession.id },
        data: { status: "FAILED", errorMessage: "Unsupported file format." },
      });
      throw new AppError(
        400,
        "UNSUPPORTED_FILE_TYPE",
        "Only valid JPEG, PNG, WebP, or HEIC images are supported."
      );
    }

    // Re-check duplicate race condition before creating Photo row
    const duplicatePhoto = await prisma.photo.findUnique({
      where: {
        eventId_checksum: {
          eventId: event.id,
          checksum: actualChecksum,
        },
      },
      select: { id: true },
    });

    if (duplicatePhoto) {
      for (let i = 0; i < uploadSession.totalChunks; i++) {
        await storage
          .deleteObject(getChunkStorageKey(event.id, uploadSession.id, i))
          .catch(() => {});
      }
      await prisma.uploadSession.update({
        where: { id: uploadSession.id },
        data: { status: "DUPLICATE", photoId: duplicatePhoto.id },
      });
      return NextResponse.json({
        ok: true,
        duplicate: true,
        photoId: duplicatePhoto.id,
      });
    }

    // Save assembled raw file to private staging and remove individual chunks
    const stagingKey = getStagingStorageKey(event.id, uploadSession.id);
    await storage.putObject({
      key: stagingKey,
      body: combined,
      contentType: mime,
    });

    for (let i = 0; i < uploadSession.totalChunks; i++) {
      await storage
        .deleteObject(getChunkStorageKey(event.id, uploadSession.id, i))
        .catch(() => {});
    }

    const fileToken = generateUnguessableSlug(21);
    const photo = await prisma.photo.create({
      data: {
        eventId: event.id,
        originalKey: `originals/${event.id}/${fileToken}.jpg`,
        previewKey: `previews/${event.id}/${fileToken}.jpg`,
        thumbKey: `thumbs/${event.id}/${fileToken}.jpg`,
        originalFilename: uploadSession.filename,
        width: 0,
        height: 0,
        byteSize: combined.byteLength,
        checksum: actualChecksum,
        status: "PENDING",
      },
    });

    await prisma.uploadSession.update({
      where: { id: uploadSession.id },
      data: { status: "PROCESSING", photoId: photo.id },
    });

    // Thumbnailing, watermarking, and face indexing ALWAYS run as background jobs
    ensureJobHandlersRegistered();
    await getJobQueue().enqueue("photo.process", {
      eventId: event.id,
      photoId: photo.id,
    });

    return NextResponse.json(
      {
        ok: true,
        duplicate: false,
        photoId: photo.id,
        status: "PENDING",
      },
      { status: 202 }
    );
  } catch (error) {
    return handleApiError(error, "POST /api/events/[eventId]/uploads/[uploadId]/complete");
  }
}
