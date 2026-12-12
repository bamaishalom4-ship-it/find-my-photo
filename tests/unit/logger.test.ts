import { describe, expect, it } from "vitest";
import { sanitizeValue } from "@/lib/logger";

describe("PII and secret log redaction", () => {
  it("redacts sensitive keys and embedded email/phone patterns", () => {
    const sanitized = sanitizeValue({
      userId: "u-123",
      email: "guest@example.com",
      phone: "+2348031234412",
      password: "SuperSecretPassword!",
      totpSecret: "JBSWY3DPEHPK3PXP",
      selfieBytes: Buffer.from("raw-selfie-image"),
      faceId: "aws-face-1234",
      nested: {
        authorization: "Bearer sk_test_123",
        note: "Contact ada@example.com or 08031234412 for help",
      },
    }) as Record<string, unknown>;

    expect(sanitized.userId).toBe("u-123");
    expect(sanitized.email).toBe("[REDACTED]");
    expect(sanitized.phone).toBe("[REDACTED]");
    expect(sanitized.password).toBe("[REDACTED]");
    expect(sanitized.totpSecret).toBe("[REDACTED]");
    expect(sanitized.selfieBytes).toBe("[REDACTED]");
    expect(sanitized.faceId).toBe("[REDACTED]");

    const nested = sanitized.nested as Record<string, unknown>;
    expect(nested.authorization).toBe("[REDACTED]");
    expect(nested.note).not.toContain("ada@example.com");
    expect(nested.note).not.toContain("08031234412");
  });
});
