import { NextResponse } from "next/server";
import { z } from "zod";
import { MAX_UPLOAD_BYTES } from "@/config/app";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";

const DEFAULT_CHUNK_SIZE = 512 * 1024; // 512 KiB
const MAX_CHUNK_SIZE = 5 * 1024 * 1024; // 5 MiB

const initUploadSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  byteSize: z.coerce.number().int().min(1).max(MAX_UPLOAD_BYTES),
  checksum: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-f0-9]{64}$/, "SHA-256 checksum is required."),
  chunkSize: z.coerce
    .number()
    .int()
    .min(1024)
    .max(MAX_CHUNK_SIZE)
    .optional()
    .default(DEFAULT_CHUNK_SIZE),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ eventId: string }> }
) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const { eventId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const body = initUploadSchema.parse(await request.json());

    // Automatic duplicate detection per event by SHA-256 checksum
    const existingPhoto = await prisma.photo.findUnique({
      where: {
        eventId_checksum: {
          eventId: event.id,
          checksum: body.checksum,
        },
      },
      select: { id: true, status: true },
    });

    if (existingPhoto && existingPhoto.status !== "DELETED") {
      return NextResponse.json({
        duplicate: true,
        resumed: false,
        photoId: existingPhoto.id,
      });
    }

    // Resume an in-progress upload session for the same checksum if present
    const existingSession = await prisma.uploadSession.findFirst({
      where: {
        eventId: event.id,
        ownerId: session.userId,
        checksum: body.checksum,
        status: "UPLOADING",
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });

    if (existingSession) {
      return NextResponse.json({
        duplicate: false,
        resumed: true,
        uploadId: existingSession.id,
        chunkSize: existingSession.chunkSize,
        totalChunks: existingSession.totalChunks,
        receivedChunks: existingSession.receivedChunks,
      });
    }

    const effectiveChunkSize = Math.min(body.chunkSize, body.byteSize);
    const totalChunks = Math.ceil(body.byteSize / effectiveChunkSize);
    if (totalChunks > 500) {
      throw new AppError(400, "TOO_MANY_CHUNKS", "Chunk size is too small for this file.");
    }

    const uploadSession = await prisma.uploadSession.create({
      data: {
        eventId: event.id,
        ownerId: session.userId,
        filename: body.filename,
        byteSize: body.byteSize,
        checksum: body.checksum,
        chunkSize: effectiveChunkSize,
        totalChunks,
        receivedChunks: [],
        status: "UPLOADING",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });

    return NextResponse.json(
      {
        duplicate: false,
        resumed: false,
        uploadId: uploadSession.id,
        chunkSize: uploadSession.chunkSize,
        totalChunks: uploadSession.totalChunks,
        receivedChunks: [],
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "POST /api/events/[eventId]/uploads/init");
  }
}
