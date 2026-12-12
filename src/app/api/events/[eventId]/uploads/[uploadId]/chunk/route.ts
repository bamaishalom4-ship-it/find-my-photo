import { NextResponse } from "next/server";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { getChunkStorageKey } from "@/lib/jobs";
import { getStorageProvider } from "@/providers";

export async function PUT(
  request: Request,
  context: { params: Promise<{ eventId: string; uploadId: string }> }
) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const { eventId, uploadId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const { searchParams } = new URL(request.url);
    const chunkIndex = Number(searchParams.get("index"));
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
      throw new AppError(400, "INVALID_CHUNK_INDEX", "Invalid chunk index.");
    }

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

    if (uploadSession.status !== "UPLOADING") {
      throw new AppError(409, "UPLOAD_NOT_ACTIVE", "Upload session is no longer accepting chunks.");
    }

    if (uploadSession.expiresAt <= new Date()) {
      throw new AppError(410, "UPLOAD_EXPIRED", "Upload session has expired.");
    }

    if (chunkIndex >= uploadSession.totalChunks) {
      throw new AppError(400, "CHUNK_OUT_OF_RANGE", "Chunk index out of range.");
    }

    const rawBytes = Buffer.from(await request.arrayBuffer());
    if (rawBytes.byteLength === 0 || rawBytes.byteLength > uploadSession.chunkSize + 1024) {
      throw new AppError(400, "INVALID_CHUNK_SIZE", "Chunk payload size is invalid.");
    }

    const storage = getStorageProvider();
    await storage.putObject({
      key: getChunkStorageKey(event.id, uploadSession.id, chunkIndex),
      body: rawBytes,
      contentType: "application/octet-stream",
    });

    const receivedSet = new Set(uploadSession.receivedChunks);
    receivedSet.add(chunkIndex);
    const updatedChunks = Array.from(receivedSet).sort((a, b) => a - b);

    await prisma.uploadSession.update({
      where: { id: uploadSession.id },
      data: { receivedChunks: updatedChunks },
    });

    return NextResponse.json({
      uploadId: uploadSession.id,
      chunkIndex,
      receivedChunks: updatedChunks,
      totalChunks: uploadSession.totalChunks,
    });
  } catch (error) {
    return handleApiError(error, "PUT /api/events/[eventId]/uploads/[uploadId]/chunk");
  }
}
