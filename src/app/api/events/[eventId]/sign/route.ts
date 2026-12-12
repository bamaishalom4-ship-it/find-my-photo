import { NextResponse } from "next/server";
import { getAppConfig } from "@/config/app";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { decryptEventPin } from "@/lib/pin";
import { generatePrintableEventSignPdf } from "@/lib/qr-sign";
import { buildEventUrl } from "@/lib/share";

export async function GET(
  request: Request,
  context: { params: Promise<{ eventId: string }> }
) {
  try {
    const session = await requirePhotographer(request);
    const { eventId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const eventUrl = buildEventUrl(event.slug);
    const pin = event.accessMode === "PIN" ? decryptEventPin(event.pinEncrypted) : null;
    const dateLabel = event.date.toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });

    const pdfBuffer = await generatePrintableEventSignPdf({
      appName: getAppConfig().appName,
      studioName: session.studioName ?? "Studio",
      eventTitle: event.title,
      eventDateLabel: dateLabel,
      eventUrl,
      pin,
      faceSearchEnabled: event.faceSearchEnabled,
    });

    const safeFilename = event.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Cache-Control": "private, no-store",
        "Content-Disposition": `attachment; filename="${safeFilename || "event"}-sign.pdf"`,
      },
    });
  } catch (error) {
    return handleApiError(error, "GET /api/events/[eventId]/sign");
  }
}
