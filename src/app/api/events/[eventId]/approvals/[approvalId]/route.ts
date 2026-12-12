import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";

const decisionSchema = z.object({
  decision: z.enum(["APPROVED", "DENIED"]),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ eventId: string; approvalId: string }> }
) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const { eventId, approvalId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const body = decisionSchema.parse(await request.json());

    const approval = await prisma.approvalRequest.findFirst({
      where: { id: approvalId, eventId: event.id },
    });
    if (!approval) {
      throw new AppError(404, "APPROVAL_NOT_FOUND", "Approval request not found.");
    }

    const now = new Date();
    await prisma.$transaction([
      prisma.approvalRequest.update({
        where: { id: approval.id },
        data: {
          status: body.decision,
          decidedById: session.userId,
          decidedAt: now,
        },
      }),
      prisma.guestSession.update({
        where: { id: approval.guestSessionId },
        data: {
          status: body.decision === "APPROVED" ? "APPROVED" : "DENIED",
        },
      }),
      prisma.reportedIssue.updateMany({
        where: {
          eventId: event.id,
          guestSessionId: approval.guestSessionId,
          type: "ACCESS_APPROVAL",
          status: "OPEN",
        },
        data: {
          status: "RESOLVED",
          resolution: body.decision === "APPROVED" ? "Approved" : "Denied",
          resolvedById: session.userId,
          resolvedAt: now,
        },
      }),
      prisma.auditLog.create({
        data: {
          actor: `user:${session.userId}`,
          action:
            body.decision === "APPROVED"
              ? "GUEST_ACCESS_APPROVED"
              : "GUEST_ACCESS_DENIED",
          entity: "ApprovalRequest",
          entityId: approval.id,
          metadata: { eventId: event.id },
        },
      }),
    ]);

    return NextResponse.json({
      ok: true,
      approvalId: approval.id,
      status: body.decision,
    });
  } catch (error) {
    return handleApiError(error, "POST /api/events/[eventId]/approvals/[approvalId]");
  }
}
