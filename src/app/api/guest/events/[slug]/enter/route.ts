import { NextResponse } from "next/server";
import { z } from "zod";
import { t } from "@/i18n";
import { sha256Hex, verifyPassword } from "@/lib/crypto";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import {
  attachGuestSessionCookies,
  createGuestSession,
  evaluateEventAvailability,
  getGuestSessionForEvent,
} from "@/lib/guest-auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const enterSchema = z.object({
  pin: z.string().trim().max(12).optional(),
  guestName: z.string().trim().min(2).max(80).optional(),
  guestNote: z.string().trim().max(240).optional(),
  phone: z.string().trim().max(30).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    assertCsrfProtection(request);
    const { slug } = await context.params;
    const ip = getClientIp(request);

    const event = await prisma.event.findUnique({
      where: { slug },
    });
    if (!event) {
      throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
    }

    const availability = evaluateEventAvailability(event);
    if (availability !== "READY") {
      throw new AppError(
        403,
        `EVENT_${availability}`,
        "This event gallery is not currently open."
      );
    }

    const body = enterSchema.parse(await request.json().catch(() => ({})));

    // Reuse existing valid session for this exact event if already active/approved
    const existing = await getGuestSessionForEvent(request, event.id);
    if (existing && (existing.status === "ACTIVE" || existing.status === "APPROVED")) {
      return NextResponse.json({
        ok: true,
        status: existing.status,
      });
    }

    if (event.accessMode === "PUBLIC") {
      const { rawToken, session } = await createGuestSession({
        eventId: event.id,
        status: "ACTIVE",
      });
      const res = NextResponse.json({ ok: true, status: session.status }, { status: 201 });
      const csrf = attachGuestSessionCookies(res, rawToken, session.expiresAt);
      res.headers.set("x-csrf-token", csrf);
      return res;
    }

    if (event.accessMode === "PIN") {
      const rl = checkRateLimit(`pin:${event.id}:${ip}`, {
        limit: 5,
        windowMs: 15 * 60 * 1000,
        lockoutMs: 15 * 60 * 1000,
      });
      if (!rl.allowed) {
        await prisma.auditLog.create({
          data: {
            actor: `ip:${sha256Hex(ip).slice(0, 12)}`,
            action: "PIN_LOCKOUT_TRIGGERED",
            entity: "Event",
            entityId: event.id,
            metadata: { lockedOut: rl.lockedOut },
          },
        });
        throw new AppError(
          429,
          "PIN_LOCKED_OUT",
          "Too many incorrect PIN attempts. Please wait 15 minutes and try again."
        );
      }

      if (!body.pin || !event.pinHash || !verifyPassword(body.pin, event.pinHash)) {
        throw new AppError(401, "INVALID_PIN", "That PIN is incorrect. Please try again.");
      }

      const { rawToken, session } = await createGuestSession({
        eventId: event.id,
        status: "ACTIVE",
      });

      const res = NextResponse.json({ ok: true, status: session.status }, { status: 201 });
      const csrf = attachGuestSessionCookies(res, rawToken, session.expiresAt);
      res.headers.set("x-csrf-token", csrf);
      return res;
    }

    // APPROVAL mode
    const rlApproval = checkRateLimit(`approval:${event.id}:${ip}`, {
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!rlApproval.allowed) {
      throw new AppError(429, "RATE_LIMITED", t("common.rateLimited"));
    }

    if (!body.guestName) {
      throw new AppError(
        400,
        "NAME_REQUIRED",
        "Please enter your name so the photographer can approve your access."
      );
    }

    const phoneHash = body.phone ? sha256Hex(body.phone) : null;
    const { rawToken, session } = await createGuestSession({
      eventId: event.id,
      status: "PENDING_APPROVAL",
      phoneHash,
    });

    const guestLabel = `Guest · ${body.guestName}`;
    const approval = await prisma.approvalRequest.create({
      data: {
        eventId: event.id,
        guestSessionId: session.id,
        guestLabel,
        note: body.guestNote ?? null,
        status: "PENDING",
      },
    });

    await prisma.reportedIssue.create({
      data: {
        eventId: event.id,
        guestSessionId: session.id,
        type: "ACCESS_APPROVAL",
        guestLabel,
        message: body.guestNote
          ? `Requesting access to ${event.title}: ${body.guestNote}`
          : `Requesting access to ${event.title}.`,
        status: "OPEN",
      },
    });

    const res = NextResponse.json(
      {
        ok: true,
        status: session.status,
        approvalRequestId: approval.id,
      },
      { status: 202 }
    );
    const csrf = attachGuestSessionCookies(res, rawToken, session.expiresAt);
    res.headers.set("x-csrf-token", csrf);
    return res;
  } catch (error) {
    return handleApiError(error, "POST /api/guest/events/[slug]/enter");
  }
}
