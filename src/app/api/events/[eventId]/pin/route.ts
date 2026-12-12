import { NextResponse } from "next/server";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { generateEventPin, prepareEventPin } from "@/lib/pin";
import {
  buildEventUrl,
  buildEventWhatsAppShareUrl,
  buildWhatsAppEventMessage,
} from "@/lib/share";

export async function POST(
  request: Request,
  context: { params: Promise<{ eventId: string }> }
) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const { eventId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    if (event.accessMode !== "PIN") {
      throw new AppError(
        400,
        "NOT_PIN_MODE",
        "PIN rotation is only available for PIN-protected events."
      );
    }

    const newPin = generateEventPin();
    const { pinHash, pinEncrypted } = prepareEventPin(newPin);

    await prisma.$transaction([
      prisma.event.update({
        where: { id: event.id },
        data: { pinHash, pinEncrypted },
      }),
      prisma.auditLog.create({
        data: {
          actor: `user:${session.userId}`,
          action: "EVENT_PIN_ROTATED",
          entity: "Event",
          entityId: event.id,
        },
      }),
    ]);

    const eventUrl = buildEventUrl(event.slug);
    return NextResponse.json({
      pin: newPin,
      whatsappMessage: buildWhatsAppEventMessage({
        title: event.title,
        url: eventUrl,
        pin: newPin,
      }),
      whatsappUrl: buildEventWhatsAppShareUrl({
        title: event.title,
        url: eventUrl,
        pin: newPin,
      }),
    });
  } catch (error) {
    return handleApiError(error, "POST /api/events/[eventId]/pin");
  }
}
