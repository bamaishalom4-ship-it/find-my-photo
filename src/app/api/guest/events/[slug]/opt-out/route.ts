import { NextResponse } from "next/server";
import { z } from "zod";
import { t } from "@/i18n";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { getGuestSessionForEvent } from "@/lib/guest-auth";
import { detectAllowedImageMagic } from "@/lib/image";
import { registerEventOptOut } from "@/lib/privacy";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { getFaceProvider } from "@/providers";

const MAX_SELFIE_BYTES = 10 * 1024 * 1024;

const optOutSchema = z.object({
  consentAccepted: z.literal(true, {
    error: "Please confirm you want us to create a one-way suppression entry for this event.",
  }),
  source: z.enum(["camera", "demo"]).default("camera"),
  imageBase64: z.string().optional(),
  demoSeed: z.string().max(64).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    assertCsrfProtection(request);
    const { slug } = await context.params;
    const ip = getClientIp(request);

    const rl = checkRateLimit(`optout:${slug}:${ip}`, {
      limit: 5,
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      throw new AppError(429, "RATE_LIMITED", t("common.rateLimited"));
    }

    const event = await prisma.event.findUnique({ where: { slug } });
    if (!event) {
      throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
    }

    const body = optOutSchema.parse(await request.json());
    const faceProvider = getFaceProvider();
    let selfieBuffer: Buffer;

    if (body.source === "demo") {
      if (faceProvider.name !== "mock") {
        throw new AppError(
          403,
          "DEMO_SELFIE_DISABLED",
          "Demo selfie is only available in sandbox mode."
        );
      }
      selfieBuffer = Buffer.from(`demo-selfie-${body.demoSeed || "guest-1"}`, "utf8");
    } else {
      if (!body.imageBase64) {
        throw new AppError(400, "SELFIE_REQUIRED", "Please take a selfie to match and suppress.");
      }
      const cleaned = body.imageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
      selfieBuffer = Buffer.from(cleaned, "base64");
      if (selfieBuffer.byteLength === 0 || selfieBuffer.byteLength > MAX_SELFIE_BYTES) {
        throw new AppError(400, "INVALID_SELFIE_SIZE", "Selfie image is invalid or too large.");
      }
      if (!detectAllowedImageMagic(selfieBuffer)) {
        throw new AppError(
          400,
          "INVALID_SELFIE_TYPE",
          "Only valid JPEG, PNG, WebP, or HEIC images are accepted."
        );
      }
    }

    const guestSession = await getGuestSessionForEvent(request, event.id);
    const result = await registerEventOptOut({
      eventId: event.id,
      selfieBuffer,
      excludeGuestSessionId: guestSession?.id ?? null,
    });

    return NextResponse.json(
      {
        ok: true,
        ...result,
        message:
          "Done. Your face has been suppressed from other guests' searches for this event, and your selfie was immediately discarded.",
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "POST /api/guest/events/[slug]/opt-out");
  }
}
