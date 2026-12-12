import { NextResponse } from "next/server";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { generateEventQrPng } from "@/lib/qr-sign";
import { buildEventUrl } from "@/lib/share";

export async function GET(
  request: Request,
  context: { params: Promise<{ eventId: string }> }
) {
  try {
    const session = await requirePhotographer(request);
    const { eventId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const { searchParams } = new URL(request.url);
    const download = searchParams.get("download") === "1";

    const url = buildEventUrl(event.slug);
    const pngBuffer = await generateEventQrPng(url, 600);
    const safeFilename = event.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);

    return new NextResponse(new Uint8Array(pngBuffer), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, no-store",
        ...(download
          ? {
              "Content-Disposition": `attachment; filename="${safeFilename || "event"}-qr.png"`,
            }
          : {}),
      },
    });
  } catch (error) {
    return handleApiError(error, "GET /api/events/[eventId]/qr");
  }
}
