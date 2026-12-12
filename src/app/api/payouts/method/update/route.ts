import { NextResponse } from "next/server";
import { z } from "zod";
import { getAppConfig } from "@/config/app";
import { requirePhotographer } from "@/lib/auth";
import { encryptField, verifyPassword } from "@/lib/crypto";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { checkRateLimit } from "@/lib/rate-limit";
import { getMessageProvider } from "@/providers";

const updatePayoutMethodSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code sent to your email."),
  bankName: z.string().trim().min(2, "Enter your bank name.").max(80),
  accountNumber: z
    .string()
    .trim()
    .regex(/^\d{8,20}$/, "Enter a valid bank account number (digits only)."),
  accountName: z.string().trim().min(2, "Enter the account holder name.").max(120),
});

export async function POST(request: Request) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);

    const rate = checkRateLimit(`payout_otp_verify:${session.userId}`, {
      limit: 5,
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
    });
    if (!rate.allowed) {
      throw new AppError(
        429,
        "RATE_LIMITED",
        "Too many verification attempts. Please wait 15 minutes and request a new code."
      );
    }

    const body = updatePayoutMethodSchema.parse(await request.json());
    const now = new Date();

    const activeToken = await prisma.authToken.findFirst({
      where: {
        userId: session.userId,
        type: "PAYOUT_CHANGE_OTP",
        usedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: "desc" },
    });

    if (!activeToken || !verifyPassword(body.code, activeToken.tokenHash)) {
      throw new AppError(
        400,
        "INVALID_OTP",
        "Invalid or expired verification code. Request a new code and try again."
      );
    }

    const encrypted = encryptField(
      JSON.stringify({
        bankName: body.bankName,
        accountNumber: body.accountNumber,
        accountName: body.accountName,
      })
    );
    const accountMasked = `••••${body.accountNumber.slice(-4)}`;

    const existingStudio = await prisma.studioProfile.findUnique({
      where: { userId: session.userId },
      select: { id: true, displayName: true, slug: true },
    });

    const fallbackSlug = `studio-${session.userId.slice(0, 8)}`;

    await prisma.$transaction([
      prisma.authToken.update({
        where: { id: activeToken.id },
        data: { usedAt: now },
      }),
      prisma.studioProfile.upsert({
        where: { userId: session.userId },
        update: {
          payoutDetailsEncrypted: encrypted,
          payoutBankName: body.bankName,
          payoutAccountMasked: accountMasked,
          payoutAccountName: body.accountName,
          payoutVerified: false,
        },
        create: {
          userId: session.userId,
          displayName: existingStudio?.displayName ?? session.studioName ?? "My Studio",
          slug: existingStudio?.slug ?? fallbackSlug,
          payoutDetailsEncrypted: encrypted,
          payoutBankName: body.bankName,
          payoutAccountMasked: accountMasked,
          payoutAccountName: body.accountName,
          payoutVerified: false,
        },
      }),
      prisma.auditLog.create({
        data: {
          actor: `user:${session.userId}`,
          action: "PAYOUT_METHOD_UPDATED",
          entity: "StudioProfile",
          entityId: existingStudio?.id ?? session.userId,
          metadata: {
            bankName: body.bankName,
            verified: false,
          },
        },
      }),
    ]);

    const appName = getAppConfig().appName;
    await getMessageProvider().send({
      channel: "email",
      recipient: session.email,
      subject: `${appName}: Payout bank details updated`,
      body: `Your payout bank account was updated to ${body.bankName} ${accountMasked}. If you did not authorize this change, reset your password and contact support immediately.`,
      purpose: "REQUEST_UPDATE",
    });

    return NextResponse.json({
      ok: true,
      method: {
        bankName: body.bankName,
        accountMasked,
        accountName: body.accountName,
        verified: false,
      },
    });
  } catch (error) {
    return handleApiError(error, "POST /api/payouts/method/update");
  }
}
