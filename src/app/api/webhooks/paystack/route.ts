import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { refundOrDisputePurchase, verifyAndFulfillPurchase } from "@/lib/payments";
import { getPaymentProvider } from "@/providers";

/**
 * Paystack server-to-server webhook handler.
 * Security rules:
 * 1. Strictly verifies x-paystack-signature HMAC-SHA512 before trusting any payload.
 * 2. Always confirms charge.success with provider verify API (amount + currency + status).
 * 3. Idempotent: duplicate or out-of-order webhooks never double-fulfill or double-credit.
 */
export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const signature = request.headers.get("x-paystack-signature") || "";

    const paymentProvider = getPaymentProvider();
    if (!paymentProvider.verifyWebhookSignature(rawBody, signature)) {
      throw new AppError(401, "INVALID_WEBHOOK_SIGNATURE", "Invalid webhook signature.");
    }

    let payload: {
      event?: string;
      data?: {
        reference?: string;
        transaction_reference?: string;
      };
    };

    try {
      payload = JSON.parse(rawBody);
    } catch {
      throw new AppError(400, "INVALID_JSON", "Malformed webhook payload.");
    }

    const eventType = payload.event ?? "";
    const reference = payload.data?.reference || payload.data?.transaction_reference || "";

    if (!reference) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    logger.info("paystack_webhook_received", { eventType });

    if (eventType === "charge.success") {
      const result = await verifyAndFulfillPurchase(reference, "WEBHOOK");
      return NextResponse.json({ ok: true, ...result });
    }

    if (eventType === "charge.failed") {
      await prisma.purchase.updateMany({
        where: { reference, status: "PENDING" },
        data: { status: "FAILED" },
      });
      return NextResponse.json({ ok: true, status: "FAILED" });
    }

    if (eventType === "refund.processed") {
      const result = await refundOrDisputePurchase({
        reference,
        targetStatus: "REFUNDED",
        actor: "system:webhook",
        invokeProviderRefund: false,
      });
      return NextResponse.json({ ok: true, ...result });
    }

    if (eventType === "charge.dispute.create") {
      const result = await refundOrDisputePurchase({
        reference,
        targetStatus: "DISPUTED",
        actor: "system:webhook",
        invokeProviderRefund: false,
      });
      return NextResponse.json({ ok: true, ...result });
    }

    return NextResponse.json({ ok: true, ignored: true });
  } catch (error) {
    return handleApiError(error, "POST /api/webhooks/paystack");
  }
}
