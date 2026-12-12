import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { hardDeletePhoto } from "@/lib/deletion";
import { handleApiError } from "@/lib/errors";

const bulkPatchSchema = z.object({
  photoIds: z.array(z.string().uuid()).min(1).max(200),
  isHighlight: z.boolean().optional(),
  isHidden: z.boolean().optional(),
});

const bulkDeleteSchema = z.object({
  photoIds: z.array(z.string().uuid()).min(1).max(200),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ eventId: string }> }
) {
  try {
    const session = await requirePhotographer(request);
    const { eventId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const { searchParams } = new URL(request.url);
    const page = Math.max(1, Number(searchParams.get("page") || 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") || 48) || 48));
    const filter = searchParams.get("filter") || "all";

    const whereClause = {
      eventId: event.id,
      status: "READY" as const,
      ...(filter === "highlights" ? { isHighlight: true } : {}),
      ...(filter === "hidden" ? { isHidden: true } : {}),
      ...(filter === "unindexed" ? { facesIndexed: false } : {}),
    };

    const [total, photos, highlightCount, hiddenCount, unindexedCount] = await Promise.all([
      prisma.photo.count({ where: whereClause }),
      prisma.photo.findMany({
        where: whereClause,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          originalFilename: true,
          width: true,
          height: true,
          faceCount: true,
          facesIndexed: true,
          isHighlight: true,
          isHidden: true,
          status: true,
          createdAt: true,
        },
      }),
      prisma.photo.count({
        where: { eventId: event.id, status: "READY", isHighlight: true },
      }),
      prisma.photo.count({
        where: { eventId: event.id, status: "READY", isHidden: true },
      }),
      prisma.photo.count({
        where: { eventId: event.id, status: "READY", facesIndexed: false },
      }),
    ]);

    return NextResponse.json({
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      counts: {
        highlights: highlightCount,
        hidden: hiddenCount,
        unindexed: unindexedCount,
      },
      photos: photos.map((p) => ({
        ...p,
        thumbUrl: `/api/events/${event.id}/photos/${p.id}/image?variant=thumb`,
        previewUrl: `/api/events/${event.id}/photos/${p.id}/image?variant=preview`,
      })),
    });
  } catch (error) {
    return handleApiError(error, "GET /api/events/[eventId]/photos");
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

    const body = bulkPatchSchema.parse(await request.json());
    const data: { isHighlight?: boolean; isHidden?: boolean } = {};
    if (body.isHighlight !== undefined) data.isHighlight = body.isHighlight;
    if (body.isHidden !== undefined) data.isHidden = body.isHidden;

    const updated = await prisma.photo.updateMany({
      where: {
        eventId: event.id,
        id: { in: body.photoIds },
      },
      data,
    });

    await prisma.auditLog.create({
      data: {
        actor: `user:${session.userId}`,
        action: "PHOTOS_BULK_UPDATED",
        entity: "Event",
        entityId: event.id,
        metadata: { count: updated.count, ...data },
      },
    });

    return NextResponse.json({ ok: true, updatedCount: updated.count });
  } catch (error) {
    return handleApiError(error, "PATCH /api/events/[eventId]/photos");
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

    const body = bulkDeleteSchema.parse(await request.json());

    const ownedPhotos = await prisma.photo.findMany({
      where: {
        eventId: event.id,
        id: { in: body.photoIds },
      },
      select: { id: true },
    });

    let deletedCount = 0;
    for (const p of ownedPhotos) {
      await hardDeletePhoto({ photoId: p.id, actor: `user:${session.userId}` });
      deletedCount += 1;
    }

    return NextResponse.json({ ok: true, deletedCount });
  } catch (error) {
    return handleApiError(error, "DELETE /api/events/[eventId]/photos");
  }
}
