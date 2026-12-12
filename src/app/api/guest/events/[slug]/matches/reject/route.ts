import { NextResponse } from "next/server";
import { z } from "zod";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { requireAuthorizedGuestSession } from "@/lib/guest-auth";

const rejectSchema = z.object({
  photoIds: z.array(z.string().uuid()).min(1).max(100),
  reportWrongMatch: z.boolean().optional().default(false),
  note: z.string().trim().max(300).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    assertCsrfProtection(request);
    const { slug } = await context.params;
    const event = await prisma.event.findUnique({ where: { slug } });
    if (!event) {
      throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
    }

    const guestSession = await requireAuthorizedGuestSession(request, event.id);
    const body = rejectSchema.parse(await request.json());

    const updated = await prisma.matchResult.updateMany({
      where: {
        guestSessionId: guestSession.id,
        photoId: { in: body.photoIds },
      },
      data: { state: "REJECTED" },
    });

    if (body.reportWrongMatch || body.photoIds.length > 1) {
      await prisma.reportedIssue.create({
        data: {
          eventId: event.id,
          guestSessionId: guestSession.id,
          photoId: body.photoIds.length === 1 ? body.photoIds[0] : null,
          type: "WRONG_MATCH",
          guestLabel: "Guest · session",
          message:
            body.note ||
            `Guest marked ${updated.count} photo(s) as not matching them.`,
          status: "OPEN",
        },
      });
    }

    await prisma.auditLog.create({
      data: {
        actor: `guest:${guestSession.id}`,
        action: "MATCHES_MARKED_NOT_ME",
        entity: "GuestSession",
        entityId: guestSession.id,
        metadata: {
          eventId: event.id,
          rejectedCount: updated.count,
        },
      },
    });

    return NextResponse.json({
      ok: true,
      rejectedCount: updated.count,
    });
  } catch (error) {
    return handleApiError(error, "POST /api/guest/events/[slug]/matches/reject");
  }
}
