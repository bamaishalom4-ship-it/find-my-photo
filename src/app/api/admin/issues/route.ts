import { NextResponse } from "next/server";
import { z } from "zod";
import { t } from "@/i18n";
import { requirePhotographer } from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";

const adminActionSchema = z.object({
  issueId: z.string().uuid(),
  action: z.enum(["HIDE_PHOTO", "RESOLVE", "DISMISS"]),
  resolution: z.string().trim().max(300).optional(),
});

async function requireAdmin(request: Request) {
  const session = await requirePhotographer(request);
  if (session.role !== "ADMIN") {
    throw new AppError(403, "ADMIN_REQUIRED", t("common.forbidden"));
  }
  return session;
}

export async function GET(request: Request) {
  try {
    await requireAdmin(request);
    const { searchParams } = new URL(request.url);
    const statusParam = searchParams.get("status")?.toUpperCase();
    const typeParam = searchParams.get("type")?.toUpperCase();

    const validStatuses = new Set(["OPEN", "RESOLVED", "DISMISSED"]);
    const validTypes = new Set([
      "FIND_ME",
      "ACCESS_APPROVAL",
      "WRONG_MATCH",
      "PRIVACY",
      "PAYMENT",
      "OTHER",
    ]);

    const issues = await prisma.reportedIssue.findMany({
      where: {
        ...(statusParam && validStatuses.has(statusParam)
          ? { status: statusParam as "OPEN" | "RESOLVED" | "DISMISSED" }
          : {}),
        ...(typeParam && validTypes.has(typeParam)
          ? {
              type: typeParam as
                | "FIND_ME"
                | "ACCESS_APPROVAL"
                | "WRONG_MATCH"
                | "PRIVACY"
                | "PAYMENT"
                | "OTHER",
            }
          : {}),
      },
      orderBy: [{ status: "asc" }, { createdAt: "asc" }],
      take: 100,
      include: {
        event: {
          select: {
            id: true,
            title: true,
            owner: { select: { studioProfile: { select: { displayName: true } } } },
          },
        },
        photo: { select: { id: true, isHidden: true, originalFilename: true } },
      },
    });

    const overdueCutoffMs = Date.now() - 48 * 60 * 60 * 1000;

    return NextResponse.json({
      issues: issues.map((item) => ({
        id: item.id,
        type: item.type,
        status: item.status,
        guestLabel: item.guestLabel,
        message: item.message,
        resolution: item.resolution,
        eventId: item.event.id,
        eventTitle: item.event.title,
        studioName: item.event.owner.studioProfile?.displayName ?? "Studio",
        photoId: item.photo?.id ?? null,
        photoHidden: item.photo?.isHidden ?? false,
        isOverduePrivacy:
          item.type === "PRIVACY" &&
          item.status === "OPEN" &&
          item.createdAt.getTime() <= overdueCutoffMs,
        createdAt: item.createdAt,
        resolvedAt: item.resolvedAt,
      })),
    });
  } catch (error) {
    return handleApiError(error, "GET /api/admin/issues");
  }
}

export async function PATCH(request: Request) {
  try {
    assertCsrfProtection(request);
    const admin = await requireAdmin(request);
    const body = adminActionSchema.parse(await request.json());

    const issue = await prisma.reportedIssue.findUnique({
      where: { id: body.issueId },
    });
    if (!issue) {
      throw new AppError(404, "ISSUE_NOT_FOUND", "Reported issue not found.");
    }

    const now = new Date();
    const resolutionText =
      body.resolution ||
      (body.action === "HIDE_PHOTO"
        ? "Photo hidden by admin"
        : body.action === "DISMISS"
          ? "Dismissed by admin"
          : "Resolved by admin");

    await prisma.$transaction(async (tx) => {
      if (body.action === "HIDE_PHOTO" && issue.photoId) {
        await tx.photo.update({
          where: { id: issue.photoId },
          data: { isHidden: true },
        });
      }

      await tx.reportedIssue.update({
        where: { id: issue.id },
        data: {
          status: body.action === "DISMISS" ? "DISMISSED" : "RESOLVED",
          resolution: resolutionText,
          resolvedById: admin.userId,
          resolvedAt: now,
        },
      });

      await tx.auditLog.create({
        data: {
          actor: `admin:${admin.userId}`,
          action: `ADMIN_ISSUE_${body.action}`,
          entity: "ReportedIssue",
          entityId: issue.id,
          metadata: {
            eventId: issue.eventId,
            photoId: issue.photoId,
          },
        },
      });
    });

    return NextResponse.json({ ok: true, issueId: issue.id, action: body.action });
  } catch (error) {
    return handleApiError(error, "PATCH /api/admin/issues");
  }
}
