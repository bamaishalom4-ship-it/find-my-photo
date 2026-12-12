import { NextResponse } from "next/server";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors";

export async function GET(
  request: Request,
  context: { params: Promise<{ eventId: string }> }
) {
  try {
    const session = await requirePhotographer(request);
    const { eventId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const [readyCount, pendingCount, failedCount, facesIndexedCount] = await Promise.all([
      prisma.photo.count({ where: { eventId: event.id, status: "READY" } }),
      prisma.photo.count({
        where: { eventId: event.id, status: { in: ["PENDING", "PROCESSING"] } },
      }),
      prisma.photo.count({ where: { eventId: event.id, status: "FAILED" } }),
      prisma.photo.count({
        where: { eventId: event.id, status: "READY", facesIndexed: true },
      }),
    ]);

    return NextResponse.json({
      uploaded: readyCount + pendingCount,
      processed: readyCount,
      facesIndexed: facesIndexedCount,
      failed: failedCount,
      pending: pendingCount,
    });
  } catch (error) {
    return handleApiError(error, "GET /api/events/[eventId]/uploads/status");
  }
}
