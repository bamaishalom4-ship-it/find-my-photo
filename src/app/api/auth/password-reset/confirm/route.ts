import { NextResponse } from "next/server";
import { z } from "zod";
import { t } from "@/i18n";
import { revokeAllUserSessions } from "@/lib/auth";
import { hashPassword, sha256Hex } from "@/lib/crypto";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";

const confirmResetSchema = z.object({
  token: z.string().min(16).max(256),
  newPassword: z.string().min(10, t("auth.passwordTooShort")).max(128),
});

export async function POST(request: Request) {
  try {
    assertCsrfProtection(request);
    const body = confirmResetSchema.parse(await request.json());
    const tokenHash = sha256Hex(body.token);

    const record = await prisma.authToken.findUnique({
      where: { tokenHash },
    });

    if (
      !record ||
      record.type !== "PASSWORD_RESET" ||
      record.usedAt ||
      record.expiresAt <= new Date()
    ) {
      throw new AppError(
        400,
        "INVALID_TOKEN",
        "This password reset link is invalid or has expired."
      );
    }

    const newHash = hashPassword(body.newPassword);
    const now = new Date();

    await prisma.$transaction([
      prisma.authToken.update({
        where: { id: record.id },
        data: { usedAt: now },
      }),
      prisma.user.update({
        where: { id: record.userId },
        data: { passwordHash: newHash },
      }),
      prisma.auditLog.create({
        data: {
          actor: `user:${record.userId}`,
          action: "PASSWORD_RESET_COMPLETED",
          entity: "User",
          entityId: record.userId,
        },
      }),
    ]);

    await revokeAllUserSessions(record.userId);

    return NextResponse.json({ ok: true, message: t("auth.resetSuccess") });
  } catch (error) {
    return handleApiError(error, "POST /api/auth/password-reset/confirm");
  }
}
