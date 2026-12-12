import { NextResponse } from "next/server";
import { z } from "zod";
import { getAppConfig } from "@/config/app";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { verifyAndFulfillPurchase } from "@/lib/payments";
import { getPaymentProvider } from "@/providers";

const payActionSchema = z.object({
  action: z.enum(["initiate", "verify"]).default("initiate"),
  payerEmail: z.string().trim().email().optional(),
  channel: z.enum(["card", "bank_transfer", "ussd"]).optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ shareToken: string }> }
) {
  try {
    const { shareToken } = await context.params;
    const purchase = await prisma.purchase.findUnique({
      where: { shareToken },
      include: {
        event: {
          select: {
            title: true,
            slug: true,
            date: true,
            owner: {
              select: { studioProfile: { select: { displayName: true } } },
            },
          },
        },
        _count: { select: { items: true } },
      },
    });

    if (!purchase) {
      throw new AppError(404, "LINK_NOT_FOUND", "Payment link not found.");
    }

    const expired = Boolean(
      purchase.status === "PENDING" &&
        purchase.payLaterExpiresAt &&
        purchase.payLaterExpiresAt <= new Date()
    );

    return NextResponse.json({
      purchase: {
        reference: purchase.reference,
        status: expired ? "EXPIRED" : purchase.status,
        payerType: purchase.payerType,
        itemCount: purchase._count.items,
        amountInt: purchase.amountInt,
        feeInt: purchase.feeInt,
        totalChargedInt: purchase.totalChargedInt,
        currency: purchase.currency,
        expiresAt: purchase.payLaterExpiresAt,
        paidAt: purchase.paidAt,
      },
      event: {
        title: purchase.event.title,
        slug: purchase.event.slug,
        date: purchase.event.date,
        studioName:
          purchase.event.owner.studioProfile?.displayName ?? getAppConfig().appName,
      },
    });
  } catch (error) {
    return handleApiError(error, "GET /api/pay/[shareToken]");
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ shareToken: string }> }
) {
  try {
    assertCsrfProtection(request);
    const { shareToken } = await context.params;
    const body = payActionSchema.parse(await request.json().catch(() => ({})));

    const purchase = await prisma.purchase.findUnique({
      where: { shareToken },
    });

    if (!purchase) {
      throw new AppError(404, "LINK_NOT_FOUND", "Payment link not found.");
    }

    if (body.action === "verify") {
      const verified = await verifyAndFulfillPurchase(purchase.reference, "VERIFY");
      return NextResponse.json({ ok: verified.status === "PAID", ...verified });
    }

    if (purchase.status === "PAID") {
      throw new AppError(409, "ALREADY_PAID", "This order has already been paid.");
    }

    if (
      purchase.status !== "PENDING" ||
      (purchase.payLaterExpiresAt && purchase.payLaterExpiresAt <= new Date())
    ) {
      throw new AppError(
        410,
        "PAYMENT_LINK_EXPIRED",
        "This payment link has expired. Ask the guest to create a fresh link."
      );
    }

    const appUrl = getAppConfig().appUrl.replace(/\/+$/, "");
    const channels: Array<"card" | "bank" | "ussd" | "bank_transfer"> =
      body.channel === "ussd"
        ? ["ussd"]
        : body.channel === "bank_transfer"
          ? ["bank_transfer", "bank"]
          : ["card", "bank_transfer", "ussd", "bank"];

    const init = await getPaymentProvider().initializeTransaction({
      reference: purchase.reference,
      amountMinor: purchase.totalChargedInt,
      currency: purchase.currency,
      email: body.payerEmail || `payer-${purchase.id.slice(0, 8)}@payments.findmyphotos.local`,
      callbackUrl: `${appUrl}/pay/${shareToken}?verify=1`,
      channels,
      metadata: {
        purchaseId: purchase.id,
        payerType: purchase.payerType,
      },
    });

    return NextResponse.json({
      reference: purchase.reference,
      authorizationUrl: init.authorizationUrl,
      accessCode: init.accessCode,
    });
  } catch (error) {
    return handleApiError(error, "POST /api/pay/[shareToken]");
  }
}
