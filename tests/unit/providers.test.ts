import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getEnv } from "@/config/env";
import { MockFaceProvider } from "@/providers/face/mock";
import { MockPaymentProvider } from "@/providers/payment/mock";
import { LocalStorageProvider } from "@/providers/storage/local";

describe("provider contracts and safety guards", () => {
  it("isolates MockFaceProvider collections strictly per event", async () => {
    const face = new MockFaceProvider();
    const colA = await face.ensureCollection("event-a");
    const colB = await face.ensureCollection("event-b");

    const sampleImg = Buffer.from("photo-bytes-event-a-001");
    await face.indexPhotoFaces({
      collectionId: colA,
      photoId: "photo-a1",
      imageBuffer: sampleImg,
    });

    // Searching event B must NEVER return faces from event A
    const resB = await face.searchBySelfie({
      collectionId: colB,
      selfieBuffer: sampleImg,
    });
    expect(resB.matches).toHaveLength(0);

    // Deleting event A collection removes all faces
    await face.deleteCollection(colA);
    expect(face.getCollectionSize(colA)).toBe(0);
  });

  it("verifies MockPaymentProvider HMAC signatures and transaction verification", async () => {
    const pay = new MockPaymentProvider();
    const init = await pay.initializeTransaction({
      reference: "fmp_ref_001",
      amountMinor: 305000,
      currency: "NGN",
      email: "guest@example.com",
      callbackUrl: "http://localhost:3000/callback",
    });
    expect(init.reference).toBe("fmp_ref_001");

    const rawBody = JSON.stringify({ event: "charge.success", data: { reference: "fmp_ref_001" } });
    const sig = pay.signWebhookPayload(rawBody);
    expect(pay.verifyWebhookSignature(rawBody, sig)).toBe(true);
    expect(pay.verifyWebhookSignature(rawBody, "deadbeef")).toBe(false);

    pay.setMockStatus("fmp_ref_001", "PAID");
    const verified = await pay.verifyTransaction("fmp_ref_001");
    expect(verified.status).toBe("PAID");
    expect(verified.amountMinor).toBe(305000);
  });

  it("blocks path traversal and caps signed download URL TTL to <= 600s", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fmp-storage-"));
    try {
      const storage = new LocalStorageProvider(tmpDir);
      await expect(
        storage.putObject({
          key: "../escape.txt",
          body: Buffer.from("nope"),
          contentType: "text/plain",
        })
      ).rejects.toThrow(/Invalid storage object key/);

      await storage.putObject({
        key: "originals/ev1/photo1.jpg",
        body: Buffer.from("jpeg-bytes"),
        contentType: "image/jpeg",
      });

      const signed = await storage.getSignedDownloadUrl({
        key: "originals/ev1/photo1.jpg",
        ttlSeconds: 99999, // attempt to request > 10 minutes
      });

      const ttlActualSec = Math.round((signed.expiresAt.getTime() - Date.now()) / 1000);
      expect(ttlActualSec).toBeLessThanOrEqual(600);

      const urlObj = new URL(signed.url);
      const validNow = LocalStorageProvider.verifySignedDownloadParams({
        key: urlObj.searchParams.get("key")!,
        exp: urlObj.searchParams.get("exp")!,
        sig: urlObj.searchParams.get("sig")!,
      });
      expect(validNow).toBe(true);

      const validAfterExpiry = LocalStorageProvider.verifySignedDownloadParams({
        key: urlObj.searchParams.get("key")!,
        exp: urlObj.searchParams.get("exp")!,
        sig: urlObj.searchParams.get("sig")!,
        nowEpochSec: Math.floor(Date.now() / 1000) + 700,
      });
      expect(validAfterExpiry).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("blocks live Paystack keys and live Rekognition unless explicitly approved in env", () => {
    expect(() =>
      getEnv({
        ...process.env,
        PAYSTACK_SECRET_KEY: "sk_live_should_be_blocked",
        ALLOW_LIVE_PAYMENTS: "false",
      })
    ).toThrow(/ALLOW_LIVE_PAYMENTS/);

    expect(() =>
      getEnv({
        ...process.env,
        FACE_PROVIDER: "aws_rekognition",
        ALLOW_LIVE_FACE_MATCHING: "false",
      })
    ).toThrow(/ALLOW_LIVE_FACE_MATCHING/);
  });
});
