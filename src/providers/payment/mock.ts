import crypto from "node:crypto";
import { getEnv } from "@/config/env";
import type {
  InitializePaymentInput,
  InitializePaymentResult,
  PaymentProvider,
  RefundPaymentResult,
  VerifiedPaymentResult,
} from "./types";

interface MockTx {
  reference: string;
  providerRef: string;
  amountMinor: number;
  currency: string;
  status: "PAID" | "PENDING" | "FAILED" | "REFUNDED";
  paidAt: Date | null;
}

export class MockPaymentProvider implements PaymentProvider {
  readonly name = "mock";
  private readonly transactions = new Map<string, MockTx>();

  async initializeTransaction(
    input: InitializePaymentInput
  ): Promise<InitializePaymentResult> {
    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new Error("Payment amount must be a positive integer in minor units.");
    }
    const providerRef = `mock_tx_${input.reference}`;
    this.transactions.set(input.reference, {
      reference: input.reference,
      providerRef,
      amountMinor: input.amountMinor,
      currency: input.currency,
      status: "PENDING",
      paidAt: null,
    });

    const appUrl = getEnv().APP_URL;
    return {
      reference: input.reference,
      authorizationUrl: `${appUrl}/mock-checkout?reference=${encodeURIComponent(input.reference)}`,
      accessCode: `mock_access_${input.reference}`,
    };
  }

  setMockStatus(
    reference: string,
    status: "PAID" | "PENDING" | "FAILED" | "REFUNDED"
  ): void {
    const tx = this.transactions.get(reference);
    if (!tx) throw new Error(`Unknown mock transaction: ${reference}`);
    tx.status = status;
    if (status === "PAID" && !tx.paidAt) {
      tx.paidAt = new Date();
    }
  }

  async verifyTransaction(reference: string): Promise<VerifiedPaymentResult> {
    const tx = this.transactions.get(reference);
    if (!tx) {
      return {
        reference,
        providerRef: "",
        status: "FAILED",
        amountMinor: 0,
        currency: "NGN",
        paidAt: null,
      };
    }
    return { ...tx };
  }

  signWebhookPayload(rawBody: string): string {
    return crypto
      .createHmac("sha512", getEnv().PAYSTACK_WEBHOOK_SECRET)
      .update(rawBody)
      .digest("hex");
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean {
    if (!signatureHeader) return false;
    const expected = this.signWebhookPayload(rawBody);
    const a = Buffer.from(expected, "hex");
    const b = Buffer.from(signatureHeader, "hex");
    if (a.length === 0 || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async refundTransaction(reference: string): Promise<RefundPaymentResult> {
    const tx = this.transactions.get(reference);
    if (tx) {
      tx.status = "REFUNDED";
    }
    return {
      reference,
      refundRef: `mock_ref_${reference}`,
      status: "PROCESSED",
    };
  }

  reset(): void {
    this.transactions.clear();
  }
}
