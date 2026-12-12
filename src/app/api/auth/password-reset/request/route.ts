import { NextResponse } from "next/server";
import { z } from "zod";
import { getAppConfig } from "@/config/app";
import { t } from "@/i18n";
import { createAuthToken } from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { getMessageProvider } from "@/providers";

const requestResetSchema = z.object({
  email: z.string().trim().email().max(255),
});

export async function POST(request: Request) {
  try {
    assertCsrfProtection(request);

    const ip = getClientIp(request);
    const rl = checkRateLimit(`pwdreset:${ip}`, {
      limit: 5,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      throw new AppError(429, "RATE_LIMITED", t("common.rateLimited"));
    }

    const body = requestResetSchema.parse(await request.json());
    const normalizedEmail = body.email.toLowerCase();

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true },
    });

    if (user) {
      const { rawToken } = await createAuthToken(user.id, "PASSWORD_RESET");
      const appConfig = getAppConfig();
      const resetUrl = `${appConfig.appUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;

      await getMessageProvider().send({
        channel: "email",
        recipient: user.email,
        subject: `Reset your ${appConfig.appName} password`,
        body: `Use this link within 2 hours to reset your password: ${resetUrl}`,
        purpose: "PASSWORD_RESET",
      });
    }

    // Always return identical success message to prevent email enumeration.
    return NextResponse.json({ ok: true, message: t("auth.resetRequestSent") });
  } catch (error) {
    return handleApiError(error, "POST /api/auth/password-reset/request");
  }
}
