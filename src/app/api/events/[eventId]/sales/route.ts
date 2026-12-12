import { NextResponse } from "next/server";
import { formatEventSalesCsv, getEventSalesAnalytics } from "@/lib/analytics";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";

export async function GET(
  request: Request,
  context: { params: Promise<{ eventId: string }> }
) {
  try {
    const session = await requirePhotographer(request);
    const { eventId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const analytics = await getEventSalesAnalytics(event.id);
    const url = new URL(request.url);

    if (url.searchParams.get("format") === "csv") {
      const csv = formatEventSalesCsv(analytics);
      const safeSlug = event.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 40) || "event";

      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeSlug}-sales.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return NextResponse.json({ analytics });
  } catch (error) {
    return handleApiError(error, "GET /api/events/[eventId]/sales");
  }
}
