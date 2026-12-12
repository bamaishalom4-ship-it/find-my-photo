import { NextResponse } from "next/server";
import { z } from "zod";
import { t } from "@/i18n";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import {
  evaluateEventAvailability,
  requireAuthorizedGuestSession,
} from "@/lib/guest-auth";
import { initiateGuestPurchase } from "@/lib/payments";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const checkoutSchema = z.object({
  photoIds: z.array(z.string().uuid()).max(500).optional(),
  isWholeGallery: z.boolean().optional().default(false),
  mode: z.enum(["PAY_NOW", "PAY_LATER", "THIRD_PARTY"]).default("PAY_NOW"),
  payerEmail: z.string().trim().email().optional(),
  recoveryPhone: z.string().trim().min(7).max(25).optional(),
  channel: z.enum(["card", "bank_transfer", "ussd"]).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    assertCsrfProtection(request);
    const { slug } = await context.params;
    const ip = getClientIp(request);

    const rl = checkRateLimit(`checkout:${slug}:${ip}`, {
      limit: 20,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      throw new AppError(429, "RATE_LIMITED", t("common.rateLimited"));
    }

    const event = await prisma.event.findUnique({ where: { slug } });
    if (!event) {
      throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
    }
    if (evaluateEventAvailability(event) !== "READY") {
      throw new AppError(403, "EVENT_UNAVAILABLE", "This event gallery is not open.");
    }

    const guestSession = await requireAuthorizedGuestSession(request, event.id);
    const body = checkoutSchema.parse(await request.json());

    const result = await initiateGuestPurchase({
      eventId: event.id,
      eventSlug: event.slug,
      guestSessionId: guestSession.id,
      selectedPhotoIds: body.photoIds,
      isWholeGallery: body.isWholeGallery,
      mode: body.mode,
      payerEmail: body.payerEmail,
      recoveryPhone: body.recoveryPhone,
      channel: body.channel,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return handleApiError(error, "POST /api/guest/events/[slug]/checkout");
  }
}
