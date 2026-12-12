import { NextResponse } from "next/server";
import { z } from "zod";
import { getAppConfig } from "@/config/app";
import { t } from "@/i18n";
import {
  attachSessionCookies,
  createAuthToken,
  createPhotographerSession,
} from "@/lib/auth";
import { generateUnguessableSlug, hashPassword } from "@/lib/crypto";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { getMessageProvider } from "@/providers";

const signupSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(10, t("auth.passwordTooShort")).max(128),
  studioName: z.string().trim().min(2).max(100),
});

function slugifyStudioName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const suffix = generateUnguessableSlug(21).slice(0, 6).toLowerCase();
  return `${base || "studio"}-${suffix}`;
}

export async function POST(request: Request) {
  try {
    assertCsrfProtection(request);

    const ip = getClientIp(request);
    const rl = checkRateLimit(`signup:${ip}`, {
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      throw new AppError(429, "RATE_LIMITED", t("common.rateLimited"));
    }

    const body = signupSchema.parse(await request.json());
    const normalizedEmail = body.email.toLowerCase();

    const existing = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });
    if (existing) {
      throw new AppError(409, "EMAIL_EXISTS", t("auth.emailAlreadyUsed"));
    }

    const plan = await prisma.plan.upsert({
      where: { code: "beta_free" },
      update: {},
      create: {
        code: "beta_free",
        name: "Beta Free",
        maxEvents: 25,
        maxStorageBytes: BigInt(50) * BigInt(1024 * 1024 * 1024), // 50 GB
        monthlyPriceInt: 0,
        currency: "NGN",
      },
    });

    const passwordHash = hashPassword(body.password);
    const studioSlug = slugifyStudioName(body.studioName);

    const user = await prisma.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        planId: plan.id,
        studioProfile: {
          create: {
            displayName: body.studioName,
            slug: studioSlug,
            publicProfileEnabled: false,
          },
        },
      },
      include: { studioProfile: true },
    });

    const { rawToken: verifyToken } = await createAuthToken(user.id, "EMAIL_VERIFY");
    const appConfig = getAppConfig();
    const verifyUrl = `${appConfig.appUrl}/verify-email?token=${encodeURIComponent(verifyToken)}`;

    await getMessageProvider().send({
      channel: "email",
      recipient: normalizedEmail,
      subject: `Verify your ${appConfig.appName} account`,
      body: `Welcome to ${appConfig.appName}. Verify your email: ${verifyUrl}`,
      purpose: "EMAIL_VERIFY",
    });

    const { rawToken, session } = await createPhotographerSession({
      userId: user.id,
      userAgent: request.headers.get("user-agent"),
      ip,
    });

    await prisma.auditLog.create({
      data: {
        actor: `user:${user.id}`,
        action: "PHOTOGRAPHER_SIGNED_UP",
        entity: "User",
        entityId: user.id,
      },
    });

    logger.info("photographer_signed_up", { userId: user.id });

    const response = NextResponse.json(
      {
        user: {
          id: user.id,
          email: user.email,
          emailVerified: false,
          totpEnabled: false,
          studioName: user.studioProfile?.displayName ?? null,
          studioSlug: user.studioProfile?.slug ?? null,
        },
      },
      { status: 201 }
    );

    const csrfToken = attachSessionCookies(response, rawToken, session.expiresAt);
    response.headers.set("x-csrf-token", csrfToken);
    return response;
  } catch (error) {
    return handleApiError(error, "POST /api/auth/signup");
  }
}
