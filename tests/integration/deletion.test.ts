import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  generateSecureToken,
  generateUnguessableSlug,
  hashPassword,
  sha256Hex,
} from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { hardDeleteGuestSessionData, hardDeletePhoto } from "@/lib/deletion";
import {
  getFaceProvider,
  getStorageProvider,
  resetProvidersForTesting,
} from "@/providers";
import type { MockFaceProvider } from "@/providers/face/mock";

describe("hard deletion of photos, face entries, and guest data (integration)", () => {
  beforeEach(async () => {
    resetProvidersForTesting();
    await prisma.auditLog.deleteMany();
    await prisma.event.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("hard-deletes photo files, face provider entries, DB records, and writes PII-free audit log", async () => {
    const plan = await prisma.plan.upsert({
      where: { code: "beta_free" },
      update: {},
      create: {
        code: "beta_free",
        name: "Beta Free",
        maxEvents: 25,
        maxStorageBytes: BigInt(10_000_000_000),
      },
    });

    const user = await prisma.user.create({
      data: {
        email: "del-owner@studio.example",
        passwordHash: hashPassword("DeleteTestPassword123!"),
        planId: plan.id,
      },
    });

    const faceProvider = getFaceProvider() as MockFaceProvider;
    const storageProvider = getStorageProvider();

    const event = await prisma.event.create({
      data: {
        ownerId: user.id,
        title: "Deletion Verification Event",
        date: new Date("2026-12-15T10:00:00Z"),
        slug: generateUnguessableSlug(21),
        faceSearchEnabled: true,
        galleryExpiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
      },
    });

    const collectionId = await faceProvider.ensureCollection(event.id);
    await prisma.event.update({
      where: { id: event.id },
      data: { faceCollectionId: collectionId },
    });

    const originalKey = `originals/${event.id}/test-photo.jpg`;
    const previewKey = `previews/${event.id}/test-photo.jpg`;
    const thumbKey = `thumbs/${event.id}/test-photo.jpg`;

    await storageProvider.putObject({
      key: originalKey,
      body: Buffer.from("fake-original-bytes"),
      contentType: "image/jpeg",
    });
    await storageProvider.putObject({
      key: previewKey,
      body: Buffer.from("fake-preview-bytes"),
      contentType: "image/jpeg",
    });
    await storageProvider.putObject({
      key: thumbKey,
      body: Buffer.from("fake-thumb-bytes"),
      contentType: "image/jpeg",
    });

    const photo = await prisma.photo.create({
      data: {
        eventId: event.id,
        originalKey,
        previewKey,
        thumbKey,
        width: 800,
        height: 1000,
        checksum: sha256Hex("fake-original-bytes"),
        status: "READY",
      },
    });

    const faces = await faceProvider.indexPhotoFaces({
      collectionId,
      photoId: photo.id,
      imageBuffer: Buffer.from("fake-preview-bytes"),
    });
    expect(faces.length).toBeGreaterThan(0);

    await prisma.faceRecord.createMany({
      data: faces.map((f) => ({
        photoId: photo.id,
        eventId: event.id,
        providerFaceId: f.providerFaceId,
        boundingBox: f.boundingBox,
      })),
    });

    // Execute hard delete
    const result = await hardDeletePhoto({
      photoId: photo.id,
      actor: `user:${user.id}`,
    });

    expect(result.deletedFaceCount).toBe(faces.length);
    expect(result.deletedStorageKeys).toBe(3);

    // Verify ALL storage files are truly gone
    expect(await storageProvider.exists(originalKey)).toBe(false);
    expect(await storageProvider.exists(previewKey)).toBe(false);
    expect(await storageProvider.exists(thumbKey)).toBe(false);

    // Verify DB records & provider face entries are truly gone
    expect(await prisma.photo.findUnique({ where: { id: photo.id } })).toBeNull();
    expect(await prisma.faceRecord.count({ where: { photoId: photo.id } })).toBe(0);
    expect(faceProvider.getCollectionSize(collectionId)).toBe(0);

    // Verify non-PII audit log exists
    const audit = await prisma.auditLog.findFirst({
      where: { action: "PHOTO_HARD_DELETED", entityId: photo.id },
    });
    expect(audit).not.toBeNull();
    expect(JSON.stringify(audit)).not.toContain("del-owner@studio.example");
  });

  it("hard-deletes guest session matches, phoneHash, and temporary selfie", async () => {
    const plan = await prisma.plan.upsert({
      where: { code: "beta_free" },
      update: {},
      create: {
        code: "beta_free",
        name: "Beta Free",
        maxEvents: 25,
        maxStorageBytes: BigInt(10_000_000_000),
      },
    });

    const user = await prisma.user.create({
      data: {
        email: "guest-del-owner@studio.example",
        passwordHash: hashPassword("DeleteTestPassword123!"),
        planId: plan.id,
      },
    });

    const event = await prisma.event.create({
      data: {
        ownerId: user.id,
        title: "Guest Deletion Event",
        date: new Date("2026-12-15T10:00:00Z"),
        slug: generateUnguessableSlug(21),
        galleryExpiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
      },
    });

    const photo = await prisma.photo.create({
      data: {
        eventId: event.id,
        originalKey: `originals/${event.id}/p1.jpg`,
        previewKey: `previews/${event.id}/p1.jpg`,
        thumbKey: `thumbs/${event.id}/p1.jpg`,
        width: 800,
        height: 1000,
        checksum: sha256Hex("photo-1"),
        status: "READY",
      },
    });

    const guestSession = await prisma.guestSession.create({
      data: {
        eventId: event.id,
        sessionTokenHash: sha256Hex(generateSecureToken(32)),
        phoneHash: sha256Hex("+2348031234412"),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });

    await prisma.matchResult.create({
      data: {
        guestSessionId: guestSession.id,
        photoId: photo.id,
        similarity: 96.4,
      },
    });

    const tempSelfieKey = `temp-selfies/${event.id}/${guestSession.id}.jpg`;
    const storage = getStorageProvider();
    await storage.putObject({
      key: tempSelfieKey,
      body: Buffer.from("temporary-selfie"),
      contentType: "image/jpeg",
    });

    const res = await hardDeleteGuestSessionData({
      guestSessionId: guestSession.id,
      actor: `guest:${guestSession.id}`,
      tempSelfieKey,
    });

    expect(res.deletedMatches).toBe(1);
    expect(await storage.exists(tempSelfieKey)).toBe(false);
    expect(
      await prisma.matchResult.count({ where: { guestSessionId: guestSession.id } })
    ).toBe(0);

    const updated = await prisma.guestSession.findUnique({
      where: { id: guestSession.id },
    });
    expect(updated?.status).toBe("DELETED");
    expect(updated?.phoneHash).toBeNull();
    expect(updated?.selfieDeletedAt).not.toBeNull();
    expect(updated?.deletedAt).not.toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { action: "GUEST_DATA_HARD_DELETED", entityId: guestSession.id },
    });
    expect(audit).not.toBeNull();
  });
});
