import { NextResponse } from "next/server";
import { z } from "zod";
import { t } from "@/i18n";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { getGuestSessionForEvent } from "@/lib/guest-auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { getMessageProvider } from "@/providers";

const requestSchema = z.object({
  type: z.enum(["FIND_ME", "PRIVACY", "WRONG_MATCH", "OTHER"]),
  guestLabel: z.string().trim().min(2).max(80).optional(),
  message: z.string().trim().min(5, "Please include a short description.").max(600),
  photoId: z.string().uuid().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    assertCsrfProtection(request);
    const { slug } = await context.params;
    const ip = getClientIp(request);

    const rl = checkRateLimit(`guest-req:${slug}:${ip}`, {
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      throw new AppError(429, "RATE_LIMITED", t("common.rateLimited"));
    }

    const event = await prisma.event.findUnique({
      where: { slug },
      include: { owner: { select: { email: true } } },
    });
    if (!event) {
      throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
    }

    const guestSession = await getGuestSessionForEvent(request, event.id);
    const body = requestSchema.parse(await request.json());

    let validPhotoId: string | null = null;
    if (body.photoId) {
      const exists = await prisma.photo.findFirst({
        where: { id: body.photoId, eventId: event.id },
        select: { id: true },
      });
      if (exists) validPhotoId = exists.id;
    }

    const issue = await prisma.reportedIssue.create({
      data: {
        eventId: event.id,
        guestSessionId: guestSession?.id ?? null,
        photoId: validPhotoId,
        type: body.type,
        guestLabel: body.guestLabel
          ? `Guest · ${body.guestLabel}`
          : "Guest · anonymous",
        message: body.message,
        status: "OPEN",
      },
    });

    await prisma.auditLog.create({
      data: {
        actor: guestSession ? `guest:${guestSession.id}` : "guest:anonymous",
        action: "GUEST_ISSUE_REPORTED",
        entity: "ReportedIssue",
        entityId: issue.id,
        metadata: {
          eventId: event.id,
          type: issue.type,
        },
      },
    });

    await getMessageProvider().send({
      channel: "email",
      recipient: event.owner.email,
      subject:
        issue.type === "PRIVACY"
          ? `Privacy concern reported for ${event.title}`
          : `New guest request for ${event.title}`,
      body: `A guest submitted a ${issue.type.replaceAll("_", " ").toLowerCase()} request for "${event.title}". Review it in your Requests inbox.`,
      purpose: "REQUEST_UPDATE",
    });

    return NextResponse.json(
      {
        ok: true,
        issueId: issue.id,
        message: "Your request has been sent to the photographer.",
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "POST /api/guest/events/[slug]/requests");
  }
}
