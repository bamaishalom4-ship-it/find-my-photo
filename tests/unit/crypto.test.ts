import { describe, expect, it } from "vitest";
import {
  decryptField,
  encryptField,
  generateTotpCode,
  generateTotpSecret,
  generateUnguessableSlug,
  hashPassword,
  verifyPassword,
  verifyTotpCode,
} from "@/lib/crypto";

describe("crypto utilities", () => {
  it("hashes and verifies passwords with argon2id", () => {
    const hash = hashPassword("CorrectHorseBatteryStaple!");
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(verifyPassword("CorrectHorseBatteryStaple!", hash)).toBe(true);
    expect(verifyPassword("WrongPassword123!", hash)).toBe(false);
  });

  it("encrypts and decrypts sensitive fields with AES-256-GCM", () => {
    const secret = JSON.stringify({ bank: "GTBank", account: "0123456789" });
    const encrypted = encryptField(secret);
    expect(encrypted).not.toContain("0123456789");
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(decryptField(encrypted)).toBe(secret);
  });

  it("generates and verifies RFC 6238 TOTP codes", () => {
    const secret = generateTotpSecret();
    const now = 1_700_000_000_000;
    const code = generateTotpCode(secret, now);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, code, now)).toBe(true);
    expect(verifyTotpCode(secret, "000000", now)).toBe(false);
  });

  it("enforces minimum length >= 21 for unguessable slugs", () => {
    const slug = generateUnguessableSlug();
    expect(slug.length).toBeGreaterThanOrEqual(21);
    expect(() => generateUnguessableSlug(12)).toThrow();
  });
});
