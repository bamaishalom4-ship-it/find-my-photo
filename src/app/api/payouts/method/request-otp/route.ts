import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getAppConfig } from "@/config/app";
import { requirePhotographer } from "@/lib/auth";
import { hashPassword } from "@/lib/crypto";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { checkRateLimit } from "@/lib/rate-limit";
import { getMessageProvider } from "@/providers";

const OTP_TTL_MINUTES = 15;

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}•••@${domain}`;
}

export async function POST(request: Request) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);

    const rate = checkRateLimit(`payout_otp_request:${session.userId}`, {
      limit: 5,
      windowMs: 15 * 60 * 1000,
    });
    if (!rate.allowed) {
      throw new AppError(
        429,
        "RATE_LIMITED",
        "Too many code requests. Please wait a few minutes and try again."
      );
    }

    const code = String(crypto.randomInt(100_000, 1_000_000));
    const tokenHash = hashPassword(code);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + OTP_TTL_MINUTES * 60 * 1000);

    await prisma.$transaction([
      prisma.authToken.updateMany({
        where: {
          userId: session.userId,
          type: "PAYOUT_CHANGE_OTP",
          usedAt: null,
        },
        data: { usedAt: now },
      }),
      prisma.authToken.create({
        data: {
          userId: session.userId,
          type: "PAYOUT_CHANGE_OTP",
          tokenHash,
          expiresAt,
        },
      }),
      prisma.auditLog.create({
        data: {
          actor: `user:${session.userId}`,
          action: "PAYOUT_CHANGE_OTP_REQUESTED",
          entity: "User",
          entityId: session.userId,
        },
      }),
    ]);

    const appName = getAppConfig().appName;
    await getMessageProvider().send({
      channel: "email",
      recipient: session.email,
      subject: `${appName}: Verification code to change payout details`,
      body: `Your 6-digit verification code to update your payout bank account is ${code}. It expires in ${OTP_TTL_MINUTES} minutes. If you did not request this change, secure your account immediately.`,
      purpose: "OTP",
    });

    return NextResponse.json({
      ok: true,
      expiresInMinutes: OTP_TTL_MINUTES,
      maskedEmail: maskEmail(session.email),
    });
  } catch (error) {
    return handleApiError(error, "POST /api/payouts/method/request-otp");
  }
}
