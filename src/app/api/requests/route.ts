import { NextResponse } from "next/server";
import { PRIVACY_OVERDUE_MS } from "@/lib/analytics";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors";

export async function GET(request: Request) {
  try {
    const session = await requirePhotographer(request);
    const url = new URL(request.url);
    const eventId = url.searchParams.get("eventId") ?? undefined;
    const statusParam = url.searchParams.get("status");

    if (eventId) {
      await requireOwnedEvent(session.userId, eventId);
    }

    const statusFilter =
      statusParam === "OPEN" || statusParam === "RESOLVED" || statusParam === "DISMISSED"
        ? statusParam
        : undefined;

    const issues = await prisma.reportedIssue.findMany({
      where: {
        event: { ownerId: session.userId },
        ...(eventId ? { eventId } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
      },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 100,
      include: {
        event: { select: { id: true, title: true } },
        photo: { select: { id: true, originalFilename: true, isHidden: true } },
      },
    });

    // Map any ACCESS_APPROVAL issues to their ApprovalRequest record
    const approvalSessionIds = issues
      .filter((i) => i.type === "ACCESS_APPROVAL" && i.guestSessionId)
      .map((i) => i.guestSessionId as string);

    const approvals =
      approvalSessionIds.length > 0
        ? await prisma.approvalRequest.findMany({
            where: {
              guestSessionId: { in: approvalSessionIds },
              event: { ownerId: session.userId },
            },
            select: { id: true, guestSessionId: true, status: true },
          })
        : [];
    const approvalBySession = new Map(approvals.map((a) => [a.guestSessionId, a]));

    const nowMs = Date.now();
    return NextResponse.json({
      requests: issues.map((issue) => {
        const approval = issue.guestSessionId
          ? approvalBySession.get(issue.guestSessionId)
          : undefined;
        const isOverduePrivacy =
          issue.type === "PRIVACY" &&
          issue.status === "OPEN" &&
          nowMs - issue.createdAt.getTime() > PRIVACY_OVERDUE_MS;

        return {
          id: issue.id,
          eventId: issue.eventId,
          eventTitle: issue.event.title,
          type: issue.type,
          guestLabel: issue.guestLabel,
          message: issue.message,
          status: issue.status,
          resolution: issue.resolution,
          photoId: issue.photoId,
          photoFilename: issue.photo?.originalFilename ?? null,
          photoIsHidden: issue.photo?.isHidden ?? false,
          approvalId: approval?.id ?? null,
          approvalStatus: approval?.status ?? null,
          isOverduePrivacy,
          createdAt: issue.createdAt.toISOString(),
          resolvedAt: issue.resolvedAt ? issue.resolvedAt.toISOString() : null,
        };
      }),
    });
  } catch (error) {
    return handleApiError(error, "GET /api/requests");
  }
}
