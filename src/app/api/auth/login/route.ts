import { NextResponse } from "next/server";
import { z } from "zod";
import { t } from "@/i18n";
import { attachSessionCookies, createPhotographerSession } from "@/lib/auth";
import {
  decryptField,
  sha256Hex,
  verifyPassword,
  verifyTotpCode,
} from "@/lib/crypto";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
  totpCode: z.string().trim().optional(),
});

export async function POST(request: Request) {
  try {
    assertCsrfProtection(request);

    const body = loginSchema.parse(await request.json());
    const normalizedEmail = body.email.toLowerCase();
    const ip = getClientIp(request);

    const rlIp = checkRateLimit(`login:ip:${ip}`, {
      limit: 15,
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
    });
    const rlAcct = checkRateLimit(`login:acct:${sha256Hex(normalizedEmail)}`, {
      limit: 8,
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
    });

    if (!rlIp.allowed || !rlAcct.allowed) {
      throw new AppError(429, "RATE_LIMITED", t("common.rateLimited"));
    }

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: { studioProfile: true },
    });

    if (!user || !verifyPassword(body.password, user.passwordHash)) {
      throw new AppError(401, "INVALID_CREDENTIALS", t("auth.invalidCredentials"));
    }

    if (user.totpEnabled && user.totpSecretEncrypted) {
      if (!body.totpCode) {
        return NextResponse.json(
          {
            error: {
              code: "TOTP_REQUIRED",
              message: t("auth.totpRequired"),
            },
          },
          { status: 403 }
        );
      }
      const secret = decryptField(user.totpSecretEncrypted);
      if (!verifyTotpCode(secret, body.totpCode)) {
        throw new AppError(401, "INVALID_TOTP", "Invalid authenticator code.");
      }
    }

    const { rawToken, session } = await createPhotographerSession({
      userId: user.id,
      userAgent: request.headers.get("user-agent"),
      ip,
    });

    await prisma.auditLog.create({
      data: {
        actor: `user:${user.id}`,
        action: "PHOTOGRAPHER_LOGGED_IN",
        entity: "PhotographerSession",
        entityId: session.id,
      },
    });

    logger.info("photographer_logged_in", { userId: user.id });

    const response = NextResponse.json({
      user: {
        id: user.id,
        email: user.email,
        emailVerified: Boolean(user.emailVerifiedAt),
        totpEnabled: user.totpEnabled,
        studioName: user.studioProfile?.displayName ?? null,
        studioSlug: user.studioProfile?.slug ?? null,
      },
    });

    const csrfToken = attachSessionCookies(response, rawToken, session.expiresAt);
    response.headers.set("x-csrf-token", csrfToken);
    return response;
  } catch (error) {
    return handleApiError(error, "POST /api/auth/login");
  }
}
