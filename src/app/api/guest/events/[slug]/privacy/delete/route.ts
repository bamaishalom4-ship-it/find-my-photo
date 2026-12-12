import { NextResponse } from "next/server";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { hardDeleteGuestSessionData } from "@/lib/deletion";
import { AppError, handleApiError } from "@/lib/errors";
import {
  clearGuestSessionCookies,
  getGuestSessionForEvent,
} from "@/lib/guest-auth";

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

    const guestSession = await getGuestSessionForEvent(request, event.id);
    if (guestSession) {
      await hardDeleteGuestSessionData({
        guestSessionId: guestSession.id,
        actor: `guest:${guestSession.id}`,
      });
    }

    const res = NextResponse.json({
      ok: true,
      message: "Your selfie reference, face matches, and session data have been deleted.",
    });
    clearGuestSessionCookies(res);
    return res;
  } catch (error) {
    return handleApiError(error, "POST /api/guest/events/[slug]/privacy/delete");
  }
}
