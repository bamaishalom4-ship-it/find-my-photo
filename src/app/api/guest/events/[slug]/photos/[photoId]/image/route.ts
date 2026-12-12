import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import {
  evaluateEventAvailability,
  requireAuthorizedGuestSession,
} from "@/lib/guest-auth";
import { getStorageProvider } from "@/providers";

/**
 * Serves ONLY watermarked, EXIF-stripped thumbnails & previews to an authorized guest session.
 * Verifies the photo is in THIS guest's active matches OR is an enabled free highlight.
 * NEVER serves original unwatermarked files.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string; photoId: string }> }
) {
  try {
    const { slug, photoId } = await context.params;
    const { searchParams } = new URL(request.url);
    const variant = searchParams.get("variant") || "thumb";

    if (variant !== "thumb" && variant !== "preview") {
      throw new AppError(
        403,
        "ORIGINAL_FORBIDDEN",
        "Unwatermarked originals cannot be accessed from the preview endpoint."
      );
    }

    const event = await prisma.event.findUnique({ where: { slug } });
    if (!event) {
      throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
    }
    if (evaluateEventAvailability(event) !== "READY") {
      throw new AppError(403, "EVENT_UNAVAILABLE", "Event is not currently open.");
    }

    const guestSession = await requireAuthorizedGuestSession(request, event.id);

    const photo = await prisma.photo.findFirst({
      where: {
        id: photoId,
        eventId: event.id,
        status: "READY",
        isHidden: false,
      },
      select: {
        id: true,
        checksum: true,
        previewKey: true,
        thumbKey: true,
        isHighlight: true,
      },
    });

    if (!photo) {
      throw new AppError(404, "PHOTO_NOT_FOUND", "Photo not found.");
    }

    const isPublicHighlight =
      photo.isHighlight &&
      (event.sponsoredMode === "FREE_HIGHLIGHTS" ||
        event.sponsoredMode === "FULL_SPONSORED");

    if (!isPublicHighlight) {
      const fullGuest = await prisma.guestSession.findUnique({
        where: { id: guestSession.id },
        select: { phoneHash: true },
      });
      const [match, entitlement] = await Promise.all([
        prisma.matchResult.findFirst({
          where: {
            guestSessionId: guestSession.id,
            photoId: photo.id,
            state: { not: "REJECTED" },
          },
          select: { id: true },
        }),
        prisma.entitlement.findFirst({
          where: {
            eventId: event.id,
            photoId: photo.id,
            revokedAt: null,
            OR: [
              { guestSessionId: guestSession.id },
              ...(fullGuest?.phoneHash
                ? [{ recoveryIdentityHash: fullGuest.phoneHash }]
                : []),
            ],
          },
          select: { id: true },
        }),
      ]);
      if (!match && !entitlement) {
        throw new AppError(
          403,
          "PHOTO_NOT_IN_RESULTS",
          "You can only view previews of your own matched or unlocked photos."
        );
      }
    }

    const etag = `"${photo.checksum}-${variant}"`;
    const cacheHeaders = {
      ETag: etag,
      "Cache-Control": "private, max-age=3600, stale-while-revalidate=600",
      Vary: "Cookie",
      "X-Robots-Tag": "noindex, nofollow",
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
      throw new AppError(404, "IMAGE_NOT_FOUND", "Preview not available.");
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
    return handleApiError(error, "GET /api/guest/events/[slug]/photos/[photoId]/image");
  }
}
