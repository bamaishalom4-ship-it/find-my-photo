import { NextResponse } from "next/server";
import { z } from "zod";
import { assertCsrfProtection } from "@/lib/csrf";
import { generateUnguessableSlug } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { requireAuthorizedGuestSession } from "@/lib/guest-auth";
import { buildZipArchive } from "@/lib/zip";
import { getMessageProvider, getStorageProvider } from "@/providers";

const zipSchema = z.object({
  photoIds: z.array(z.string().uuid()).max(500).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    assertCsrfProtection(request);
    const { slug } = await context.params;
    const event = await prisma.event.findUnique({ where: { slug } });
    if (!event) {
      throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
    }

    const guestSession = await requireAuthorizedGuestSession(request, event.id);
    const fullGuest = await prisma.guestSession.findUnique({
      where: { id: guestSession.id },
      select: { id: true, phoneHash: true },
    });

    const body = zipSchema.parse(await request.json().catch(() => ({})));
    const now = new Date();

    const entitlements = await prisma.entitlement.findMany({
      where: {
        eventId: event.id,
        revokedAt: null,
        ...(body.photoIds && body.photoIds.length > 0
          ? { photoId: { in: body.photoIds } }
          : {}),
        OR: [
          { guestSessionId: guestSession.id },
          ...(fullGuest?.phoneHash
            ? [{ recoveryIdentityHash: fullGuest.phoneHash }]
            : []),
        ],
        AND: [
          {
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
        ],
      },
      include: {
        photo: {
          select: {
            id: true,
            originalKey: true,
            originalFilename: true,
            status: true,
          },
        },
      },
    });

    const uniqueByPhoto = new Map(
      entitlements
        .filter((e) => e.photo.status === "READY")
        .map((e) => [e.photo.id, e.photo])
    );

    // If specific photoIds were requested, reject if ANY requested photo lacks entitlement
    if (body.photoIds && body.photoIds.length > 0) {
      for (const reqId of body.photoIds) {
        if (!uniqueByPhoto.has(reqId)) {
          throw new AppError(
            403,
            "ENTITLEMENT_REQUIRED",
            "One or more selected photos have not been unlocked."
          );
        }
      }
    }

    if (uniqueByPhoto.size === 0) {
      throw new AppError(
        403,
        "ENTITLEMENT_REQUIRED",
        "You have no unlocked photos available to download."
      );
    }

    const storage = getStorageProvider();
    const entries: Array<{ filename: string; data: Buffer }> = [];
    let idx = 1;
    for (const photo of uniqueByPhoto.values()) {
      const data = await storage.getObject(photo.originalKey);
      if (!data) continue;
      const baseName =
        photo.originalFilename || `photo-${String(idx).padStart(3, "0")}.jpg`;
      entries.push({ filename: `${String(idx).padStart(3, "0")}_${baseName}`, data });
      idx += 1;
    }

    if (entries.length === 0) {
      throw new AppError(404, "FILES_UNAVAILABLE", "Photo files could not be retrieved.");
    }

    const zipBuffer = buildZipArchive(entries);
    const zipToken = generateUnguessableSlug(21);
    const zipKey = `zips/${event.id}/${zipToken}.zip`;

    await storage.putObject({
      key: zipKey,
      body: zipBuffer,
      contentType: "application/zip",
    });

    const safeEventName = event.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
    const downloadFilename = `${safeEventName || "event"}-photos.zip`;

    const signed = await storage.getSignedDownloadUrl({
      key: zipKey,
      downloadFilename,
    });

    const whatsappUrl = getMessageProvider().buildWhatsAppShareUrl(
      `Here is your ZIP download link for ${entries.length} full-resolution photos from ${event.title} (valid for 10 minutes):\n${signed.url}`
    );

    return NextResponse.json({
      downloadUrl: signed.url,
      expiresAt: signed.expiresAt,
      fileCount: entries.length,
      byteSize: zipBuffer.byteLength,
      filename: downloadFilename,
      whatsappUrl,
    });
  } catch (error) {
    return handleApiError(error, "POST /api/guest/events/[slug]/downloads/zip");
  }
}
