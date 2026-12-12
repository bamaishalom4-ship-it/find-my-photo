import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePhotographer } from "@/lib/auth";
import { decryptField, verifyTotpCode } from "@/lib/crypto";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";

const verifyTotpSchema = z.object({
  code: z.string().regex(/^\d{6}$/, "Enter a 6-digit authenticator code."),
});

export async function POST(request: Request) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const body = verifyTotpSchema.parse(await request.json());

    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { totpSecretEncrypted: true },
    });

    if (!user?.totpSecretEncrypted) {
      throw new AppError(400, "TOTP_NOT_INITIALIZED", "Start 2FA setup first.");
    }

    const secret = decryptField(user.totpSecretEncrypted);
    if (!verifyTotpCode(secret, body.code)) {
      throw new AppError(400, "INVALID_TOTP", "Invalid authenticator code.");
    }

    await prisma.$transaction([
      prisma.user.update({
        where: { id: session.userId },
        data: { totpEnabled: true },
      }),
      prisma.auditLog.create({
        data: {
          actor: `user:${session.userId}`,
          action: "TOTP_ENABLED",
          entity: "User",
          entityId: session.userId,
        },
      }),
    ]);

    return NextResponse.json({ ok: true, totpEnabled: true });
  } catch (error) {
    return handleApiError(error, "POST /api/auth/totp/verify");
  }
}
