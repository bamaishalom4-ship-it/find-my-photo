import { NextResponse } from "next/server";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { getStorageProvider } from "@/providers";

/**
 * Serves ONLY watermarked preview or thumbnail images to the authenticated owning photographer.
 * Originals are NEVER served by this endpoint.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ eventId: string; photoId: string }> }
) {
  try {
    const session = await requirePhotographer(request);
    const { eventId, photoId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const { searchParams } = new URL(request.url);
    const variant = searchParams.get("variant") || "thumb";
    if (variant !== "thumb" && variant !== "preview") {
      throw new AppError(
        403,
        "ORIGINAL_FORBIDDEN",
        "Only watermarked thumbnail and preview variants are served here."
      );
    }

    const photo = await prisma.photo.findFirst({
      where: { id: photoId, eventId: event.id, status: "READY" },
      select: { checksum: true, previewKey: true, thumbKey: true },
    });

    if (!photo) {
      throw new AppError(404, "PHOTO_NOT_FOUND", "Photo not found.");
    }

    const etag = `"${photo.checksum}-${variant}"`;
    const cacheHeaders = {
      ETag: etag,
      "Cache-Control": "private, max-age=3600, stale-while-revalidate=600",
      Vary: "Cookie",
    };

    if (request.headers.get("if-none-match") === etag) {
      return new NextResponse(null, {
        status: 304,
        headers: cacheHeaders,
      });
    }

    const key = variant === "preview" ? photo.previewKey : photo.thumbKey;
    const bytes = await getStorageProvider().getObject(key);
    if (!bytes) {
      throw new AppError(404, "IMAGE_NOT_FOUND", "Image file not found.");
    }

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Length": String(bytes.byteLength),
        ...cacheHeaders,
      },
    });
  } catch (error) {
    return handleApiError(error, "GET /api/events/[eventId]/photos/[photoId]/image");
  }
}
