import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePhotographer } from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { getMessageProvider } from "@/providers";

const requestActionSchema = z
  .object({
    action: z.enum(["APPROVE", "DENY", "HIDE_PHOTO", "REPLY", "RESOLVE"]),
    replyMessage: z.string().trim().min(2).max(1000).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action === "REPLY" && !data.replyMessage) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["replyMessage"],
        message: "Please write a short reply message before sending.",
      });
    }
  });

export async function POST(
  request: Request,
  context: { params: Promise<{ issueId: string }> }
) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const { issueId } = await context.params;
    const body = requestActionSchema.parse(await request.json());

    const issue = await prisma.reportedIssue.findFirst({
      where: {
        id: issueId,
        event: { ownerId: session.userId },
      },
      include: {
        event: { select: { id: true, title: true } },
      },
    });

    if (!issue) {
      throw new AppError(404, "REQUEST_NOT_FOUND", "Request not found.");
    }

    const now = new Date();
    let resolution = "Resolved";
    let auditAction = "REQUEST_RESOLVED";
    let notificationBody = `Your request regarding ${issue.event.title} has been resolved.`;
    let notificationPurpose: "APPROVAL_NOTICE" | "REQUEST_UPDATE" = "REQUEST_UPDATE";

    if (body.action === "APPROVE" || body.action === "DENY") {
      if (issue.type !== "ACCESS_APPROVAL") {
        throw new AppError(
          400,
          "INVALID_ACTION",
          "Approve and Deny only apply to access approval requests."
        );
      }
      const approved = body.action === "APPROVE";
      resolution = approved ? "Approved" : "Denied";
      auditAction = approved ? "GUEST_ACCESS_APPROVED" : "GUEST_ACCESS_DENIED";
      notificationPurpose = "APPROVAL_NOTICE";
      notificationBody = approved
        ? `Your access to ${issue.event.title} has been approved. Return to the event link to find your photos.`
        : `Your access request for ${issue.event.title} was not approved.`;

      await prisma.$transaction(async (tx) => {
        if (issue.guestSessionId) {
          await tx.approvalRequest.updateMany({
            where: {
              eventId: issue.eventId,
              guestSessionId: issue.guestSessionId,
            },
            data: {
              status: approved ? "APPROVED" : "DENIED",
              decidedById: session.userId,
              decidedAt: now,
            },
          });
          await tx.guestSession.update({
            where: { id: issue.guestSessionId },
            data: { status: approved ? "APPROVED" : "DENIED" },
          });
        }
        await tx.reportedIssue.update({
          where: { id: issue.id },
          data: {
            status: "RESOLVED",
            resolution,
            resolvedById: session.userId,
            resolvedAt: now,
          },
        });
        await tx.auditLog.create({
          data: {
            actor: `user:${session.userId}`,
            action: auditAction,
            entity: "ReportedIssue",
            entityId: issue.id,
            metadata: { eventId: issue.eventId, resolution },
          },
        });
      });
    } else if (body.action === "HIDE_PHOTO") {
      resolution = issue.photoId ? "Photo hidden" : "Resolved";
      auditAction = "PRIVACY_PHOTO_HIDDEN";
      notificationBody = `We have reviewed your privacy request for ${issue.event.title} and hidden the requested photo from guest results.`;

      await prisma.$transaction(async (tx) => {
        if (issue.photoId) {
          await tx.photo.updateMany({
            where: { id: issue.photoId, eventId: issue.eventId },
            data: { isHidden: true },
          });
        }
        await tx.reportedIssue.update({
          where: { id: issue.id },
          data: {
            status: "RESOLVED",
            resolution,
            resolvedById: session.userId,
            resolvedAt: now,
          },
        });
        await tx.auditLog.create({
          data: {
            actor: `user:${session.userId}`,
            action: auditAction,
            entity: "ReportedIssue",
            entityId: issue.id,
            metadata: {
              eventId: issue.eventId,
              photoHidden: Boolean(issue.photoId),
            },
          },
        });
      });
    } else if (body.action === "REPLY") {
      resolution = "Reply sent";
      auditAction = "REQUEST_REPLIED";
      notificationBody = `Message from ${session.studioName ?? "the photographer"} (${issue.event.title}): ${body.replyMessage}`;

      await prisma.$transaction([
        prisma.reportedIssue.update({
          where: { id: issue.id },
          data: {
            status: "RESOLVED",
            resolution,
            resolvedById: session.userId,
            resolvedAt: now,
          },
        }),
        prisma.auditLog.create({
          data: {
            actor: `user:${session.userId}`,
            action: auditAction,
            entity: "ReportedIssue",
            entityId: issue.id,
            metadata: { eventId: issue.eventId, type: issue.type },
          },
        }),
      ]);
    } else {
      resolution = "Resolved";
      auditAction = "REQUEST_RESOLVED";

      await prisma.$transaction([
        prisma.reportedIssue.update({
          where: { id: issue.id },
          data: {
            status: "RESOLVED",
            resolution,
            resolvedById: session.userId,
            resolvedAt: now,
          },
        }),
        prisma.auditLog.create({
          data: {
            actor: `user:${session.userId}`,
            action: auditAction,
            entity: "ReportedIssue",
            entityId: issue.id,
            metadata: { eventId: issue.eventId, type: issue.type },
          },
        }),
      ]);
    }

    // Dispatch notification via MessageProvider (mock in sandbox/local, never leaks raw PII to logs)
    await getMessageProvider().send({
      channel: "sms",
      recipient: issue.guestSessionId ? `guest-session:${issue.guestSessionId}` : issue.guestLabel,
      subject: `${issue.event.title} update`,
      body: notificationBody,
      purpose: notificationPurpose,
    });

    return NextResponse.json({
      ok: true,
      request: {
        id: issue.id,
        status: "RESOLVED",
        resolution,
        resolvedAt: now.toISOString(),
      },
    });
  } catch (error) {
    return handleApiError(error, "POST /api/requests/[issueId]/action");
  }
}
