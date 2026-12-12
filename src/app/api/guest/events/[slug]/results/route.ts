import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import {
  evaluateEventAvailability,
  requireAuthorizedGuestSession,
} from "@/lib/guest-auth";

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const event = await prisma.event.findUnique({ where: { slug } });
    if (!event) {
      throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
    }
    if (evaluateEventAvailability(event) !== "READY") {
      throw new AppError(403, "EVENT_UNAVAILABLE", "This event gallery is not open.");
    }

    const guestSession = await requireAuthorizedGuestSession(request, event.id);
    const { searchParams } = new URL(request.url);
    const tab = searchParams.get("tab") === "highlights" ? "highlights" : "matches";
    const page = Math.max(1, Number(searchParams.get("page") || 1) || 1);
    const limit = Math.min(60, Math.max(1, Number(searchParams.get("limit") || 24) || 24));

    const highlightsEnabled =
      event.sponsoredMode === "FREE_HIGHLIGHTS" ||
      event.sponsoredMode === "FULL_SPONSORED";

    const [matchTotal, highlightTotal, ownedEntitlements] = await Promise.all([
      prisma.matchResult.count({
        where: {
          guestSessionId: guestSession.id,
          state: { not: "REJECTED" },
          photo: { eventId: event.id, status: "READY", isHidden: false },
        },
      }),
      highlightsEnabled
        ? prisma.photo.count({
            where: {
              eventId: event.id,
              status: "READY",
              isHidden: false,
              isHighlight: true,
            },
          })
        : Promise.resolve(0),
      prisma.entitlement.findMany({
        where: {
          eventId: event.id,
          guestSessionId: guestSession.id,
          revokedAt: null,
        },
        select: { photoId: true },
      }),
    ]);

    const ownedSet = new Set(ownedEntitlements.map((e) => e.photoId));

    if (tab === "highlights") {
      if (!highlightsEnabled) {
        return NextResponse.json({
          tab: "highlights",
          page: 1,
          total: 0,
          totalPages: 1,
          matchTotal,
          highlightTotal: 0,
          photos: [],
        });
      }

      const highlights = await prisma.photo.findMany({
        where: {
          eventId: event.id,
          status: "READY",
          isHidden: false,
          isHighlight: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip: (page - 1) * limit,
        take: limit,
        select: { id: true, width: true, height: true, isHighlight: true },
      });

      return NextResponse.json({
        tab: "highlights",
        page,
        total: highlightTotal,
        totalPages: Math.max(1, Math.ceil(highlightTotal / limit)),
        matchTotal,
        highlightTotal,
        photos: highlights.map((p) => ({
          id: p.id,
          width: p.width,
          height: p.height,
          isHighlight: true,
          isFree: true,
          owned: true,
          thumbUrl: `/api/guest/events/${event.slug}/photos/${p.id}/image?variant=thumb`,
          previewUrl: `/api/guest/events/${event.slug}/photos/${p.id}/image?variant=preview`,
        })),
      });
    }

    const matches = await prisma.matchResult.findMany({
      where: {
        guestSessionId: guestSession.id,
        state: { not: "REJECTED" },
        photo: { eventId: event.id, status: "READY", isHidden: false },
      },
      orderBy: [{ similarity: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
      include: {
        photo: {
          select: { id: true, width: true, height: true, isHighlight: true },
        },
      },
    });

    return NextResponse.json({
      tab: "matches",
      page,
      total: matchTotal,
      totalPages: Math.max(1, Math.ceil(matchTotal / limit)),
      matchTotal,
      highlightTotal,
      photos: matches.map((m) => ({
        id: m.photo.id,
        width: m.photo.width,
        height: m.photo.height,
        isHighlight: m.photo.isHighlight,
        isFree:
          event.sponsoredMode === "FULL_SPONSORED" ||
          (event.sponsoredMode === "FREE_HIGHLIGHTS" && m.photo.isHighlight),
        owned: ownedSet.has(m.photo.id),
        thumbUrl: `/api/guest/events/${event.slug}/photos/${m.photo.id}/image?variant=thumb`,
        previewUrl: `/api/guest/events/${event.slug}/photos/${m.photo.id}/image?variant=preview`,
      })),
    });
  } catch (error) {
    return handleApiError(error, "GET /api/guest/events/[slug]/results");
  }
}
