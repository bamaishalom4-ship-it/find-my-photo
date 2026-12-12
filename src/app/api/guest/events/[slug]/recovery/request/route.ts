import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { t } from "@/i18n";
import { hashPassword, sha256Hex } from "@/lib/crypto";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { normalizePhoneForHash } from "@/lib/payments";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { getMessageProvider } from "@/providers";

const requestOtpSchema = z.object({
  phone: z.string().trim().min(7, "Enter a valid phone number.").max(25),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    assertCsrfProtection(request);
    const { slug } = await context.params;
    const ip = getClientIp(request);

    const rlIp = checkRateLimit(`otp:req:ip:${slug}:${ip}`, {
      limit: 5,
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
    });
    if (!rlIp.allowed) {
      throw new AppError(429, "RATE_LIMITED", t("common.rateLimited"));
    }

    const event = await prisma.event.findUnique({ where: { slug } });
    if (!event) {
      throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
    }

    const body = requestOtpSchema.parse(await request.json());
    const normalizedPhone = normalizePhoneForHash(body.phone);
    const phoneHash = sha256Hex(normalizedPhone);

    const rlPhone = checkRateLimit(`otp:req:phone:${event.id}:${phoneHash}`, {
      limit: 4,
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
    });
    if (!rlPhone.allowed) {
      throw new AppError(429, "RATE_LIMITED", t("common.rateLimited"));
    }

    // Only dispatch an OTP if matching active entitlements exist for this phoneHash,
    // while ALWAYS returning the exact same response to prevent phone enumeration.
    const entitlementCount = await prisma.entitlement.count({
      where: {
        eventId: event.id,
        recoveryIdentityHash: phoneHash,
        revokedAt: null,
      },
    });

    if (entitlementCount > 0) {
      const otpCode = String(crypto.randomInt(100000, 1000000));
      await prisma.recoveryOtp.create({
        data: {
          eventId: event.id,
          phoneHash,
          codeHash: hashPassword(otpCode),
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        },
      });

      await getMessageProvider().send({
        channel: "sms",
        recipient: normalizedPhone,
        body: `Your recovery code for ${event.title} is ${otpCode}. It expires in 10 minutes.`,
        purpose: "OTP",
      });
    }

    return NextResponse.json({
      ok: true,
      message:
        "If unlocked photos exist for that phone number, a 6-digit recovery code has been sent.",
    });
  } catch (error) {
    return handleApiError(error, "POST /api/guest/events/[slug]/recovery/request");
  }
}
