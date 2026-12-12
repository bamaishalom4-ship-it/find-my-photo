import crypto from "node:crypto";
import { decryptField, encryptField, hashPassword } from "./crypto";

export function generateEventPin(): string {
  return String(crypto.randomInt(1000, 10000));
}

export function prepareEventPin(pin: string): {
  pinHash: string;
  pinEncrypted: string;
} {
  return {
    pinHash: hashPassword(pin),
    pinEncrypted: encryptField(pin),
  };
}

export function decryptEventPin(pinEncrypted: string | null | undefined): string | null {
  if (!pinEncrypted) return null;
  try {
    return decryptField(pinEncrypted);
  } catch {
    return null;
  }
}
