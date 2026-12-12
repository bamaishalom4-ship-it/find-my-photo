import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { decryptEventPin, generateEventPin, prepareEventPin } from "@/lib/pin";
import {
  buildEventUrl,
  buildEventWhatsAppShareUrl,
  buildWhatsAppEventMessage,
} from "@/lib/share";
import { getFaceProvider, getStorageProvider } from "@/providers";

const updateEventSchema = z.object({
  title: z.string().trim().min(2).max(140).optional(),
  status: z.enum(["DRAFT", "LIVE", "CLOSED", "ARCHIVED"]).optional(),
  accessMode: z.enum(["PUBLIC", "PIN", "APPROVAL"]).optional(),
  pricePerPhotoMinor: z.coerce.number().int().min(0).max(50_000_000).optional(),
  galleryCapMinor: z.coerce.number().int().min(0).max(500_000_000).optional(),
  extendDays: z.coerce.number().int().min(1).max(365).optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ eventId: string }> }
) {
  try {
    const session = await requirePhotographer(request);
    const { eventId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const [
      readyCount,
      pendingCount,
      failedCount,
      facesIndexedCount,
      highlightCount,
      hiddenCount,
      openRequestCount,
    ] = await Promise.all([
      prisma.photo.count({ where: { eventId: event.id, status: "READY" } }),
      prisma.photo.count({
        where: { eventId: event.id, status: { in: ["PENDING", "PROCESSING"] } },
      }),
      prisma.photo.count({ where: { eventId: event.id, status: "FAILED" } }),
      prisma.photo.count({
        where: { eventId: event.id, status: "READY", facesIndexed: true },
      }),
      prisma.photo.count({
        where: { eventId: event.id, status: "READY", isHighlight: true },
      }),
      prisma.photo.count({
        where: { eventId: event.id, status: "READY", isHidden: true },
      }),
      prisma.reportedIssue.count({
        where: { eventId: event.id, status: "OPEN" },
      }),
    ]);

    const pin = event.accessMode === "PIN" ? decryptEventPin(event.pinEncrypted) : null;
    const eventUrl = buildEventUrl(event.slug);

    return NextResponse.json({
      event: {
        id: event.id,
        title: event.title,
        date: event.date,
        slug: event.slug,
        accessMode: event.accessMode,
        pin,
        faceSearchEnabled: event.faceSearchEnabled,
        childrenSearchable: event.childrenSearchable,
        allowGallerySelfie: event.allowGallerySelfie,
        currency: event.currency,
        pricePerPhoto: event.pricePerPhoto,
        galleryCap: event.galleryCap,
        platformFeePct: event.platformFeePct,
        processingFee: event.processingFee,
        sponsoredMode: event.sponsoredMode,
        sponsoredDownloadCapPerGuest: event.sponsoredDownloadCapPerGuest,
        status: event.status,
        galleryOpensAt: event.galleryOpensAt,
        galleryExpiresAt: event.galleryExpiresAt,
      },
      share: {
        eventUrl,
        whatsappMessage: buildWhatsAppEventMessage({
          title: event.title,
          url: eventUrl,
          pin,
        }),
        whatsappUrl: buildEventWhatsAppShareUrl({
          title: event.title,
          url: eventUrl,
          pin,
        }),
      },
      stats: {
        uploaded: readyCount + pendingCount,
        processed: readyCount,
        facesIndexed: facesIndexedCount,
        failed: failedCount,
        pending: pendingCount,
        highlights: highlightCount,
        hidden: hiddenCount,
        unindexed: Math.max(0, readyCount - facesIndexedCount),
        openRequests: openRequestCount,
      },
    });
  } catch (error) {
    return handleApiError(error, "GET /api/events/[eventId]");
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ eventId: string }> }
) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const { eventId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);
    const body = updateEventSchema.parse(await request.json());

    if (body.status === "LIVE" && !session.emailVerifiedAt) {
      throw new AppError(
        403,
        "EMAIL_UNVERIFIED",
        "Verify your email address before setting an event live."
      );
    }

    const updateData: Record<string, unknown> = {};
    if (body.title !== undefined) updateData.title = body.title;
    if (body.status !== undefined) updateData.status = body.status;
    if (body.pricePerPhotoMinor !== undefined) {
      updateData.pricePerPhoto = body.pricePerPhotoMinor;
    }
    if (body.galleryCapMinor !== undefined) {
      updateData.galleryCap = body.galleryCapMinor;
    }
    if (body.extendDays !== undefined) {
      const base =
        event.galleryExpiresAt > new Date() ? event.galleryExpiresAt : new Date();
      updateData.galleryExpiresAt = new Date(
        base.getTime() + body.extendDays * 24 * 60 * 60 * 1000
      );
    }
    if (body.accessMode !== undefined) {
      updateData.accessMode = body.accessMode;
      if (body.accessMode === "PIN" && !event.pinHash) {
        const pin = generateEventPin();
        const prepared = prepareEventPin(pin);
        updateData.pinHash = prepared.pinHash;
        updateData.pinEncrypted = prepared.pinEncrypted;
      }
    }

    const updated = await prisma.event.update({
      where: { id: event.id },
      data: updateData,
    });

    await prisma.auditLog.create({
      data: {
        actor: `user:${session.userId}`,
        action: "EVENT_UPDATED",
        entity: "Event",
        entityId: event.id,
        metadata: {
          status: updated.status,
          accessMode: updated.accessMode,
        },
      },
    });

    return NextResponse.json({
      event: {
        id: updated.id,
        title: updated.title,
        status: updated.status,
        accessMode: updated.accessMode,
        galleryExpiresAt: updated.galleryExpiresAt,
      },
    });
  } catch (error) {
    return handleApiError(error, "PATCH /api/events/[eventId]");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ eventId: string }> }
) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const { eventId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const photos = await prisma.photo.findMany({
      where: { eventId: event.id },
      select: { originalKey: true, previewKey: true, thumbKey: true },
    });

    if (event.faceCollectionId) {
      await getFaceProvider().deleteCollection(event.faceCollectionId);
    }

    const storage = getStorageProvider();
    for (const p of photos) {
      await storage.deleteObject(p.originalKey).catch(() => {});
      await storage.deleteObject(p.previewKey).catch(() => {});
      await storage.deleteObject(p.thumbKey).catch(() => {});
    }

    await prisma.$transaction([
      prisma.event.delete({ where: { id: event.id } }),
      prisma.auditLog.create({
        data: {
          actor: `user:${session.userId}`,
          action: "EVENT_DELETED",
          entity: "Event",
          entityId: event.id,
          metadata: { deletedPhotoCount: photos.length },
        },
      }),
    ]);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error, "DELETE /api/events/[eventId]");
  }
}
