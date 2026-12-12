import { NextResponse } from "next/server";
import { z } from "zod";
import { t } from "@/i18n";
import { sha256Hex } from "@/lib/crypto";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";

const verifySchema = z.object({
  token: z.string().min(16).max(256),
});

export async function POST(request: Request) {
  try {
    assertCsrfProtection(request);
    const body = verifySchema.parse(await request.json());
    const tokenHash = sha256Hex(body.token);

    const record = await prisma.authToken.findUnique({
      where: { tokenHash },
    });

    if (
      !record ||
      record.type !== "EMAIL_VERIFY" ||
      record.usedAt ||
      record.expiresAt <= new Date()
    ) {
      throw new AppError(400, "INVALID_TOKEN", t("auth.verifyEmailInvalid"));
    }

    const now = new Date();
    await prisma.$transaction([
      prisma.authToken.update({
        where: { id: record.id },
        data: { usedAt: now },
      }),
      prisma.user.update({
        where: { id: record.userId },
        data: { emailVerifiedAt: now },
      }),
      prisma.auditLog.create({
        data: {
          actor: `user:${record.userId}`,
          action: "EMAIL_VERIFIED",
          entity: "User",
          entityId: record.userId,
        },
      }),
    ]);

    return NextResponse.json({ ok: true, message: t("auth.verifyEmailSuccess") });
  } catch (error) {
    return handleApiError(error, "POST /api/auth/verify-email");
  }
}
