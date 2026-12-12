import { NextResponse } from "next/server";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";

export async function GET(
  request: Request,
  context: { params: Promise<{ eventId: string }> }
) {
  try {
    const session = await requirePhotographer(request);
    const { eventId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    return NextResponse.json({
      event: {
        id: event.id,
        title: event.title,
        date: event.date,
        slug: event.slug,
        accessMode: event.accessMode,
        faceSearchEnabled: event.faceSearchEnabled,
        childrenSearchable: event.childrenSearchable,
        allowGallerySelfie: event.allowGallerySelfie,
        currency: event.currency,
        pricePerPhoto: event.pricePerPhoto,
        galleryCap: event.galleryCap,
        platformFeePct: event.platformFeePct,
        processingFee: event.processingFee,
        sponsoredMode: event.sponsoredMode,
        status: event.status,
        galleryOpensAt: event.galleryOpensAt,
        galleryExpiresAt: event.galleryExpiresAt,
      },
    });
  } catch (error) {
    return handleApiError(error, "GET /api/events/[eventId]");
  }
}
