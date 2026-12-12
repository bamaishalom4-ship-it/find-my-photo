import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { hardDeletePhoto } from "@/lib/deletion";
import { AppError, handleApiError } from "@/lib/errors";

const patchPhotoSchema = z.object({
  isHighlight: z.boolean().optional(),
  isHidden: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ eventId: string; photoId: string }> }
) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const { eventId, photoId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const existing = await prisma.photo.findFirst({
      where: { id: photoId, eventId: event.id },
      select: { id: true },
    });
    if (!existing) {
      throw new AppError(404, "PHOTO_NOT_FOUND", "Photo not found.");
    }

    const body = patchPhotoSchema.parse(await request.json());
    const updated = await prisma.photo.update({
      where: { id: existing.id },
      data: {
        ...(body.isHighlight !== undefined ? { isHighlight: body.isHighlight } : {}),
        ...(body.isHidden !== undefined ? { isHidden: body.isHidden } : {}),
      },
      select: {
        id: true,
        isHighlight: true,
        isHidden: true,
      },
    });

    await prisma.auditLog.create({
      data: {
        actor: `user:${session.userId}`,
        action: "PHOTO_UPDATED",
        entity: "Photo",
        entityId: updated.id,
        metadata: {
          eventId: event.id,
          isHighlight: updated.isHighlight,
          isHidden: updated.isHidden,
        },
      },
    });

    return NextResponse.json({ photo: updated });
  } catch (error) {
    return handleApiError(error, "PATCH /api/events/[eventId]/photos/[photoId]");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ eventId: string; photoId: string }> }
) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const { eventId, photoId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const existing = await prisma.photo.findFirst({
      where: { id: photoId, eventId: event.id },
      select: { id: true },
    });
    if (!existing) {
      throw new AppError(404, "PHOTO_NOT_FOUND", "Photo not found.");
    }

    const res = await hardDeletePhoto({
      photoId: existing.id,
      actor: `user:${session.userId}`,
    });

    return NextResponse.json({ ok: true, ...res });
  } catch (error) {
    return handleApiError(error, "DELETE /api/events/[eventId]/photos/[photoId]");
  }
}
