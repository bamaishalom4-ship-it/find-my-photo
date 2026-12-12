import { NextResponse } from "next/server";
import { z } from "zod";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { requireAuthorizedGuestSession } from "@/lib/guest-auth";
import { verifyAndFulfillPurchase } from "@/lib/payments";

const verifySchema = z.object({
  reference: z.string().min(8).max(100),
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
    const body = verifySchema.parse(await request.json());

    // Ensure the purchase belongs to this event and this guest session
    const purchase = await prisma.purchase.findFirst({
      where: {
        reference: body.reference,
        eventId: event.id,
        guestSessionId: guestSession.id,
      },
      select: { id: true, reference: true },
    });

    if (!purchase) {
      throw new AppError(404, "PURCHASE_NOT_FOUND", "Order not found for your session.");
    }

    const result = await verifyAndFulfillPurchase(purchase.reference, "VERIFY");
    return NextResponse.json({
      ok: result.status === "PAID",
      ...result,
    });
  } catch (error) {
    return handleApiError(error, "POST /api/guest/events/[slug]/payments/verify");
  }
}
