import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePhotographer } from "@/lib/auth";
import { decryptField, verifyPassword, verifyTotpCode } from "@/lib/crypto";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";

const disableTotpSchema = z.object({
  password: z.string().min(1),
  code: z.string().regex(/^\d{6}$/),
});

export async function POST(request: Request) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const body = disableTotpSchema.parse(await request.json());

    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { passwordHash: true, totpSecretEncrypted: true, totpEnabled: true },
    });

    if (!user || !verifyPassword(body.password, user.passwordHash)) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Incorrect password.");
    }

    if (!user.totpEnabled || !user.totpSecretEncrypted) {
      return NextResponse.json({ ok: true, totpEnabled: false });
    }

    const secret = decryptField(user.totpSecretEncrypted);
    if (!verifyTotpCode(secret, body.code)) {
      throw new AppError(400, "INVALID_TOTP", "Invalid authenticator code.");
    }

    await prisma.$transaction([
      prisma.user.update({
        where: { id: session.userId },
        data: { totpEnabled: false, totpSecretEncrypted: null },
      }),
      prisma.auditLog.create({
        data: {
          actor: `user:${session.userId}`,
          action: "TOTP_DISABLED",
          entity: "User",
          entityId: session.userId,
        },
      }),
    ]);

    return NextResponse.json({ ok: true, totpEnabled: false });
  } catch (error) {
    return handleApiError(error, "POST /api/auth/totp/disable");
  }
}
