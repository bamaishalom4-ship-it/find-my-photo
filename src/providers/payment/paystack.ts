import crypto from "node:crypto";
import { getEnv } from "@/config/env";
import type {
  InitializePaymentInput,
  InitializePaymentResult,
  PaymentProvider,
  RefundPaymentResult,
  VerifiedPaymentResult,
} from "./types";

const PAYSTACK_BASE_URL = "https://api.paystack.co";
const PAYSTACK_TIMEOUT_MS = 12_000;

/**
 * Paystack PaymentProvider (NGN card, bank transfer, USSD).
 * Blocks sk_live_* secret keys unless ALLOW_LIVE_PAYMENTS=true.
 */
export class PaystackProvider implements PaymentProvider {
  readonly name = "paystack";

  private getSecretKey(): string {
    const env = getEnv();
    if (env.PAYSTACK_SECRET_KEY.startsWith("sk_live_") && !env.ALLOW_LIVE_PAYMENTS) {
      throw new Error("Live Paystack keys are blocked unless ALLOW_LIVE_PAYMENTS=true.");
    }
    return env.PAYSTACK_SECRET_KEY;
  }

  async initializeTransaction(
    input: InitializePaymentInput
  ): Promise<InitializePaymentResult> {
    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new Error("Paystack amount must be a positive integer in kobo/minor units.");
    }

    const res = await fetch(`${PAYSTACK_BASE_URL}/transaction/initialize`, {
      method: "POST",
      signal: AbortSignal.timeout(PAYSTACK_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${this.getSecretKey()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        reference: input.reference,
        amount: input.amountMinor,
        currency: input.currency,
        email: input.email,
        callback_url: input.callbackUrl,
        channels: input.channels ?? ["card", "bank", "ussd", "bank_transfer"],
        metadata: input.metadata ?? {},
      }),
    });

    const json = (await res.json()) as {
      status: boolean;
      message?: string;
      data?: { authorization_url: string; access_code: string; reference: string };
    };

    if (!res.ok || !json.status || !json.data) {
      throw new Error(`Paystack initialize failed: ${json.message ?? res.statusText}`);
    }

    return {
      reference: json.data.reference,
      authorizationUrl: json.data.authorization_url,
      accessCode: json.data.access_code,
    };
  }

  async verifyTransaction(reference: string): Promise<VerifiedPaymentResult> {
    const res = await fetch(
      `${PAYSTACK_BASE_URL}/transaction/verify/${encodeURIComponent(reference)}`,
      {
        method: "GET",
        signal: AbortSignal.timeout(PAYSTACK_TIMEOUT_MS),
        headers: {
          Authorization: `Bearer ${this.getSecretKey()}`,
        },
      }
    );

    const json = (await res.json()) as {
      status: boolean;
      data?: {
        id: number;
        reference: string;
        status: string;
        amount: number;
        currency: string;
        paid_at: string | null;
      };
    };

    if (!res.ok || !json.status || !json.data) {
      return {
        reference,
        providerRef: "",
        status: "FAILED",
        amountMinor: 0,
        currency: "NGN",
        paidAt: null,
      };
    }

    const mappedStatus =
      json.data.status === "success"
        ? "PAID"
        : json.data.status === "reversed"
          ? "REFUNDED"
          : json.data.status === "pending" || json.data.status === "ongoing"
            ? "PENDING"
            : "FAILED";

    return {
      reference: json.data.reference,
      providerRef: String(json.data.id),
      status: mappedStatus,
      amountMinor: json.data.amount,
      currency: json.data.currency,
      paidAt: json.data.paid_at ? new Date(json.data.paid_at) : null,
    };
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean {
    if (!signatureHeader) return false;
    const secret = getEnv().PAYSTACK_WEBHOOK_SECRET || this.getSecretKey();
    const expected = crypto.createHmac("sha512", secret).update(rawBody).digest("hex");
    const a = Buffer.from(expected, "hex");
    const b = Buffer.from(signatureHeader, "hex");
    if (a.length === 0 || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async refundTransaction(
    reference: string,
    amountMinor?: number
  ): Promise<RefundPaymentResult> {
    const res = await fetch(`${PAYSTACK_BASE_URL}/refund`, {
      method: "POST",
      signal: AbortSignal.timeout(PAYSTACK_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${this.getSecretKey()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        transaction: reference,
        ...(amountMinor ? { amount: amountMinor } : {}),
      }),
    });

    const json = (await res.json()) as {
      status: boolean;
      message?: string;
      data?: { id: number; status: string };
    };

    if (!res.ok || !json.status || !json.data) {
      throw new Error(`Paystack refund failed: ${json.message ?? res.statusText}`);
    }

    return {
      reference,
      refundRef: String(json.data.id),
      status: json.data.status === "processed" ? "PROCESSED" : "PENDING",
    };
  }
}
