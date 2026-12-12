import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { getAppConfig } from "@/config/app";
import { requirePhotographer } from "@/lib/auth";
import {
  buildTotpOtpauthUri,
  encryptField,
  generateTotpSecret,
} from "@/lib/crypto";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors";

export async function POST(request: Request) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);

    const secret = generateTotpSecret();
    const encrypted = encryptField(secret);
    const otpauthUri = buildTotpOtpauthUri(
      secret,
      session.email,
      getAppConfig().appName
    );
    const qrDataUrl = await QRCode.toDataURL(otpauthUri, {
      width: 220,
      margin: 1,
      color: { dark: "#1d1a17", light: "#ffffff" },
    });

    await prisma.user.update({
      where: { id: session.userId },
      data: {
        totpSecretEncrypted: encrypted,
        totpEnabled: false,
      },
    });

    return NextResponse.json({ secret, otpauthUri, qrDataUrl });
  } catch (error) {
    return handleApiError(error, "POST /api/auth/totp/setup");
  }
}
