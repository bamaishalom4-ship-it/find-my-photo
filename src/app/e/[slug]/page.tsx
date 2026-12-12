import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { GuestEventFlow } from "@/components/guest/GuestEventFlow";
import { GUEST_SESSION_COOKIE, getAppConfig } from "@/config/app";
import { sha256Hex } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { evaluateEventAvailability } from "@/lib/guest-auth";
import { getFaceProvider } from "@/providers";

export const dynamic = "force-dynamic";

export default async function GuestEventPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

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
    notFound();
  }

  const availability = evaluateEventAvailability(event);
  const config = getAppConfig();

  // Check existing event-scoped guest session cookie (never leaks across events)
  const store = await cookies();
  const rawToken = store.get(GUEST_SESSION_COOKIE)?.value;
  let sessionState = {
    authenticated: false,
    status: null as string | null,
    hasConsent: false,
    approvalStatus: null as string | null,
  };

  if (rawToken) {
    const guestSession = await prisma.guestSession.findUnique({
      where: { sessionTokenHash: sha256Hex(rawToken) },
      select: {
        id: true,
        eventId: true,
        status: true,
        expiresAt: true,
        deletedAt: true,
      },
    });
    if (
      guestSession &&
      guestSession.eventId === event.id &&
      !guestSession.deletedAt &&
      guestSession.expiresAt > new Date()
    ) {
      const [consentCount, approval] = await Promise.all([
        prisma.consentRecord.count({
          where: { eventId: event.id, guestSessionId: guestSession.id },
        }),
        prisma.approvalRequest.findUnique({
          where: { guestSessionId: guestSession.id },
          select: { status: true },
        }),
      ]);
      sessionState = {
        authenticated:
          guestSession.status === "ACTIVE" || guestSession.status === "APPROVED",
        status: guestSession.status,
        hasConsent: consentCount > 0,
        approvalStatus: approval?.status ?? null,
      };
    }
  }

  return (
    <GuestEventFlow
      initial={{
        event: {
          id: event.id,
          slug: event.slug,
          title: event.title,
          dateIso: event.date.toISOString(),
          studioName: event.owner.studioProfile?.displayName ?? config.appName,
          studioSlug: event.owner.studioProfile?.publicProfileEnabled
            ? event.owner.studioProfile.slug
            : null,
          availability,
          accessMode: event.accessMode,
          faceSearchEnabled: event.faceSearchEnabled,
          childrenSearchable: event.childrenSearchable,
          allowGallerySelfie: event.allowGallerySelfie,
          galleryOpensAtIso: event.galleryOpensAt.toISOString(),
          galleryExpiresAtIso: event.galleryExpiresAt.toISOString(),
          photoCount: event._count.photos,
          currency: event.currency,
          pricePerPhoto: event.pricePerPhoto,
          galleryCap: event.galleryCap,
          processingFee: event.processingFee,
          sponsoredMode: event.sponsoredMode,
        },
        session: sessionState,
        policyVersion: config.privacyPolicyVersion,
        selfieRetentionHours: config.retention.selfieHours,
        isMockFaceProvider: getFaceProvider().name === "mock",
      }}
    />
  );
}
