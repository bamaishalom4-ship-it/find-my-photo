import { NextResponse } from "next/server";
import { z } from "zod";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { requireAuthorizedGuestSession } from "@/lib/guest-auth";
import { issueSignedOriginalDownload } from "@/lib/payments";

const grantSchema = z.object({
  photoId: z.string().uuid(),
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
    const body = grantSchema.parse(await request.json());

    const grant = await issueSignedOriginalDownload({
      eventId: event.id,
      guestSessionId: guestSession.id,
      photoId: body.photoId,
    });

    return NextResponse.json(grant);
  } catch (error) {
    return handleApiError(error, "POST /api/guest/events/[slug]/downloads/grant");
  }
}
