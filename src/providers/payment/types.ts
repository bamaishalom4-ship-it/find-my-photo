export interface InitializePaymentInput {
  reference: string;
  amountMinor: number; // integer smallest unit (kobo for NGN)
  currency: string;
  email: string;
  callbackUrl: string;
  channels?: Array<"card" | "bank" | "ussd" | "bank_transfer">;
  metadata?: Record<string, string | number | boolean>;
}

export interface InitializePaymentResult {
  reference: string;
  authorizationUrl: string;
  accessCode: string;
}

export interface VerifiedPaymentResult {
  reference: string;
  providerRef: string;
  status: "PAID" | "PENDING" | "FAILED" | "REFUNDED";
  amountMinor: number;
  currency: string;
  paidAt: Date | null;
}

export interface RefundPaymentResult {
  reference: string;
  refundRef: string;
  status: "PROCESSED" | "PENDING";
}

export interface PaymentProvider {
  readonly name: string;
  initializeTransaction(input: InitializePaymentInput): Promise<InitializePaymentResult>;
  verifyTransaction(reference: string): Promise<VerifiedPaymentResult>;
  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean;
  refundTransaction(reference: string, amountMinor?: number): Promise<RefundPaymentResult>;
}
