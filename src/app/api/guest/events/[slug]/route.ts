import { NextResponse } from "next/server";
import { getAppConfig } from "@/config/app";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import {
  evaluateEventAvailability,
  getGuestSessionForEvent,
} from "@/lib/guest-auth";
import { getFaceProvider } from "@/providers";

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const event = await prisma.event.findUnique({
      where: { slug },
      include: {
        owner: {
          include: {
            studioProfile: {
              select: { displayName: true, slug: true, publicProfileEnabled: true },
            },
          },
        },
        _count: {
          select: {
            photos: { where: { status: "READY", isHidden: false } },
          },
        },
      },
    });

    if (!event) {
      throw new AppError(404, "EVENT_NOT_FOUND", "This event gallery could not be found.");
    }

    const availability = evaluateEventAvailability(event);
    const guestSession = await getGuestSessionForEvent(request, event.id);

    let hasConsent = false;
    let approvalStatus: string | null = null;

    if (guestSession) {
      const [consentCount, approval] = await Promise.all([
        prisma.consentRecord.count({
          where: { eventId: event.id, guestSessionId: guestSession.id },
        }),
        prisma.approvalRequest.findUnique({
          where: { guestSessionId: guestSession.id },
          select: { status: true },
        }),
      ]);
      hasConsent = consentCount > 0;
      approvalStatus = approval?.status ?? null;
    }

    const config = getAppConfig();

    return NextResponse.json({
      event: {
        id: event.id,
        slug: event.slug,
        title: event.title,
        date: event.date,
        studioName: event.owner.studioProfile?.displayName ?? config.appName,
        studioSlug: event.owner.studioProfile?.publicProfileEnabled
          ? event.owner.studioProfile.slug
          : null,
        availability,
        accessMode: event.accessMode,
        faceSearchEnabled: event.faceSearchEnabled,
        childrenSearchable: event.childrenSearchable,
        allowGallerySelfie: event.allowGallerySelfie,
        galleryOpensAt: event.galleryOpensAt,
        galleryExpiresAt: event.galleryExpiresAt,
        photoCount: event._count.photos,
        currency: event.currency,
        pricePerPhoto: event.pricePerPhoto,
        galleryCap: event.galleryCap,
        processingFee: event.processingFee,
        sponsoredMode: event.sponsoredMode,
      },
      session: guestSession
        ? {
            authenticated: true,
            status: guestSession.status,
            hasConsent,
            approvalStatus,
          }
        : {
            authenticated: false,
            status: null,
            hasConsent: false,
            approvalStatus: null,
          },
      policyVersion: config.privacyPolicyVersion,
      selfieRetentionHours: config.retention.selfieHours,
      isMockFaceProvider: getFaceProvider().name === "mock",
    });
  } catch (error) {
    return handleApiError(error, "GET /api/guest/events/[slug]");
  }
}
