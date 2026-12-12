import { NextResponse } from "next/server";
import { z } from "zod";
import { sha256Hex, verifyPassword } from "@/lib/crypto";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { attachGuestSessionCookies, createGuestSession } from "@/lib/guest-auth";
import { normalizePhoneForHash } from "@/lib/payments";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const verifyOtpSchema = z.object({
  phone: z.string().trim().min(7).max(25),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code."),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    assertCsrfProtection(request);
    const { slug } = await context.params;
    const ip = getClientIp(request);

    const event = await prisma.event.findUnique({ where: { slug } });
    if (!event) {
      throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
    }

    const body = verifyOtpSchema.parse(await request.json());
    const phoneHash = sha256Hex(normalizePhoneForHash(body.phone));

    const rl = checkRateLimit(`otp:verify:${event.id}:${ip}:${phoneHash}`, {
      limit: 5,
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      throw new AppError(
        429,
        "OTP_LOCKED_OUT",
        "Too many failed recovery code attempts. Please wait 15 minutes."
      );
    }

    const otpRecord = await prisma.recoveryOtp.findFirst({
      where: {
        eventId: event.id,
        phoneHash,
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });

    if (!otpRecord || otpRecord.attempts >= 5 || !verifyPassword(body.code, otpRecord.codeHash)) {
      if (otpRecord) {
        await prisma.recoveryOtp.update({
          where: { id: otpRecord.id },
          data: { attempts: { increment: 1 } },
        });
      }
      throw new AppError(401, "INVALID_OTP", "That recovery code is invalid or expired.");
    }

    await prisma.recoveryOtp.update({
      where: { id: otpRecord.id },
      data: { usedAt: new Date() },
    });

    // Create a fresh event-scoped session bound ONLY to this phoneHash's valid entitlements.
    // Never restores or reveals anyone else's photos or face data.
    const { rawToken, session } = await createGuestSession({
      eventId: event.id,
      status: "ACTIVE",
      phoneHash,
    });

    const entitlements = await prisma.entitlement.findMany({
      where: {
        eventId: event.id,
        recoveryIdentityHash: phoneHash,
        revokedAt: null,
      },
      include: {
        photo: { select: { id: true, width: true, height: true, status: true } },
      },
    });

    const restoredPhotoIds = Array.from(
      new Set(
        entitlements
          .filter((e) => e.photo.status === "READY")
          .map((e) => e.photo.id)
      )
    );

    await prisma.auditLog.create({
      data: {
        actor: `guest:${session.id}`,
        action: "GUEST_ENTITLEMENTS_RECOVERED",
        entity: "Event",
        entityId: event.id,
        metadata: { restoredCount: restoredPhotoIds.length },
      },
    });

    const res = NextResponse.json({
      ok: true,
      restoredCount: restoredPhotoIds.length,
      photos: restoredPhotoIds.map((photoId) => ({
        id: photoId,
        thumbUrl: `/api/guest/events/${event.slug}/photos/${photoId}/image?variant=thumb`,
        previewUrl: `/api/guest/events/${event.slug}/photos/${photoId}/image?variant=preview`,
      })),
    });

    const csrf = attachGuestSessionCookies(res, rawToken, session.expiresAt);
    res.headers.set("x-csrf-token", csrf);
    return res;
  } catch (error) {
    return handleApiError(error, "POST /api/guest/events/[slug]/recovery/verify");
  }
}
