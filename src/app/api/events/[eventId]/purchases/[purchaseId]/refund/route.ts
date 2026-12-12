import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { refundOrDisputePurchase } from "@/lib/payments";

const refundBodySchema = z.object({
  status: z.enum(["REFUNDED", "DISPUTED"]).optional().default("REFUNDED"),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ eventId: string; purchaseId: string }> }
) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const { eventId, purchaseId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const body = refundBodySchema.parse(await request.json().catch(() => ({})));

    const purchase = await prisma.purchase.findFirst({
      where: { id: purchaseId, eventId: event.id },
      select: { id: true, reference: true, status: true },
    });

    if (!purchase) {
      throw new AppError(404, "PURCHASE_NOT_FOUND", "Purchase not found.");
    }

    if (purchase.status !== "PAID" && purchase.status !== "DISPUTED") {
      throw new AppError(
        400,
        "CANNOT_REFUND",
        "Only paid or disputed purchases can be refunded."
      );
    }

    const result = await refundOrDisputePurchase({
      reference: purchase.reference,
      targetStatus: body.status,
      actor: `user:${session.userId}`,
      invokeProviderRefund: body.status === "REFUNDED",
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(
      error,
      "POST /api/events/[eventId]/purchases/[purchaseId]/refund"
    );
  }
}
