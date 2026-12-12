import { NextResponse } from "next/server";
import { z } from "zod";
import { assertCsrfProtection } from "@/lib/csrf";
import { AppError, handleApiError } from "@/lib/errors";
import { verifyAndFulfillPurchase } from "@/lib/payments";
import { getPaymentProvider } from "@/providers";
import { MockPaymentProvider } from "@/providers/payment/mock";

const mockCompleteSchema = z.object({
  reference: z.string().min(8).max(100),
  outcome: z.enum(["PAID", "PENDING", "FAILED"]),
});

/**
 * Sandbox-only endpoint for MockPaymentProvider checkout simulation.
 * Strictly disabled whenever PAYMENT_PROVIDER !== "mock".
 */
export async function POST(request: Request) {
  try {
    assertCsrfProtection(request);
    const provider = getPaymentProvider();
    if (!(provider instanceof MockPaymentProvider)) {
      throw new AppError(
        403,
        "MOCK_CHECKOUT_DISABLED",
        "Mock checkout is only enabled in sandbox mode."
      );
    }

    const body = mockCompleteSchema.parse(await request.json());
    provider.setMockStatus(body.reference, body.outcome);

    if (body.outcome === "PAID") {
      const fulfilled = await verifyAndFulfillPurchase(body.reference, "VERIFY");
      return NextResponse.json({ ok: true, ...fulfilled });
    }

    return NextResponse.json({ ok: true, status: body.outcome });
  } catch (error) {
    return handleApiError(error, "POST /api/mock-checkout/complete");
  }
}
